import { redactApiKeys } from '../redaction/redact-api-keys';

export type ProblemCode =
  | 'not-json'
  | 'unsupported-version'
  | 'missing'
  | 'unknown-field'
  | 'wrong-type'
  | 'out-of-range'
  | 'bad-format'
  | 'duplicate';

export interface Problem {
  /** Where the problem is, for example `progress[3].fsrs.stability`. Empty for the whole file. */
  readonly path: string;
  readonly code: ProblemCode;
}

/**
 * Turns untrusted data into a T built only from known fields. Adds every problem it finds to
 * `problems`; returns undefined when there is no usable value.
 */
export type Decoder<T> = (value: unknown, path: string, problems: Problem[]) => T | undefined;

export type Decoded<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly Problem[] };

export function decode<T>(decoder: Decoder<T>, data: unknown): Decoded<T> {
  const problems: Problem[] = [];
  const value = decoder(data, '', problems);
  return value === undefined || problems.length > 0 ? { ok: false, problems } : { ok: true, value };
}

/** Copies a T without the fields its decoder does not know, at any depth. */
export function copyKnownFields<T>(decoder: Decoder<T>, value: T): T {
  const problems: Problem[] = [];
  const copy = decoder(value, '', problems);
  const real = problems.filter(({ code }) => code !== 'unknown-field');
  if (copy === undefined || real.length > 0) throw new Error(describeProblems(real));
  return copy;
}

export function describeProblems(problems: readonly Problem[]): string {
  return problems.map(({ path, code }) => `${path || 'the whole value'}: ${code}`).join('; ');
}

/** Rejects half of a surrogate pair, which SQLite cannot store as UTF-8. `format` is often a RegExp. */
export function string(format?: { test(value: string): boolean }): Decoder<string> {
  return (value, path, problems) => {
    if (typeof value !== 'string') return reject(problems, path, 'wrong-type');
    if (/\p{Surrogate}/u.test(value) || format?.test(value) === false) {
      return reject(problems, path, 'bad-format');
    }
    return value;
  };
}

export function number(inRange: (value: number) => boolean = () => true): Decoder<number> {
  return (value, path, problems) => {
    if (typeof value !== 'number') return reject(problems, path, 'wrong-type');
    // JSON.parse reads 1e999 as Infinity.
    if (!Number.isFinite(value) || !inRange(value)) return reject(problems, path, 'out-of-range');
    return value;
  };
}

export function integer(inRange: (value: number) => boolean): Decoder<number> {
  const decodeNumber = number(inRange);
  return (value, path, problems) =>
    Number.isFinite(value) && !Number.isInteger(value)
      ? reject(problems, path, 'wrong-type')
      : decodeNumber(value, path, problems);
}

export function oneOf<const T extends string | number>(allowed: readonly T[]): Decoder<T> {
  return (value, path, problems) => {
    const match = allowed.find((option) => option === value);
    if (match !== undefined) return match;
    const sameType = allowed.some((option) => typeof option === typeof value);
    return reject(problems, path, sameType ? 'out-of-range' : 'wrong-type');
  };
}

export function nullable<T>(decoder: Decoder<T>): Decoder<T | null> {
  return (value, path, problems) => (value === null ? null : decoder(value, path, problems));
}

interface OptionalField<T> {
  readonly optional: Decoder<T>;
}

export function optional<T>(decoder: Decoder<T>): OptionalField<T> {
  return { optional: decoder };
}

type Fields<T> = {
  readonly [K in keyof T]-?: object extends Pick<T, K>
    ? OptionalField<Exclude<T[K], undefined>>
    : Decoder<T[K]>;
};

export function object<T extends object>(fields: Fields<T>): Decoder<T> {
  const known: [string, Decoder<unknown> | OptionalField<unknown>][] = Object.entries(fields);
  return (value, path, problems) => {
    if (!isRecord(value)) return reject(problems, path, 'wrong-type');
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(fields, key)) reject(problems, fieldPath(path, key), 'unknown-field');
    }
    const entries: [string, unknown][] = [];
    let complete = true;
    for (const [key, field] of known) {
      const isOptional = typeof field !== 'function';
      const at = fieldPath(path, key);
      if (!Object.hasOwn(value, key)) {
        if (isOptional) continue;
        reject(problems, at, 'missing');
        complete = false;
        continue;
      }
      const decoded = (isOptional ? field.optional : field)(value[key], at, problems);
      if (decoded === undefined) complete = false;
      entries.push([key, decoded]);
    }
    // `Fields<T>` pairs every key of T with a decoder of its type.
    return complete ? (Object.fromEntries(entries) as T) : undefined;
  };
}

/** An object with free keys. Built from entries, so a `__proto__` key stays plain data. */
export function record<T>(decodeValue: Decoder<T>): Decoder<Readonly<Record<string, T>>> {
  return (value, path, problems) => {
    if (!isRecord(value)) return reject(problems, path, 'wrong-type');
    const entries: [string, T][] = [];
    for (const [key, item] of Object.entries(value)) {
      const decoded = decodeValue(item, fieldPath(path, key), problems);
      if (decoded !== undefined) entries.push([key, decoded]);
    }
    return Object.fromEntries(entries);
  };
}

interface ListRules<T> {
  readonly min?: number;
  readonly max?: number;
  /** Fields that together identify an item; the second item with the same values is reported. */
  readonly uniqueBy?: readonly (keyof T & string)[];
}

export function list<T>(
  decodeItem: Decoder<T>,
  { min = 0, max = Number.POSITIVE_INFINITY, uniqueBy = [] }: ListRules<T> = {},
): Decoder<readonly T[]> {
  return (value, path, problems) => {
    if (!Array.isArray(value)) return reject(problems, path, 'wrong-type');
    if (value.length < min || value.length > max) reject(problems, path, 'out-of-range');
    const items: T[] = [];
    const seen = new Set<string>();
    value.forEach((item: unknown, index) => {
      const at = `${path}[${index}]`;
      const decoded = decodeItem(item, at, problems);
      if (decoded !== undefined) items.push(decoded);
      // Read from the raw item, so that another mistake in it does not hide the duplicate.
      const id = isRecord(item) ? uniqueBy.map((field) => item[field]) : [];
      if (id.length === 0 || !id.every(isKeyPart)) return;
      const key = JSON.stringify(id);
      if (seen.has(key)) {
        const [field] = uniqueBy;
        const single = uniqueBy.length === 1 && field !== undefined;
        reject(problems, single ? fieldPath(at, field) : at, 'duplicate');
      }
      seen.add(key);
    });
    return items.length === value.length ? items : undefined;
  };
}

/** Adds rules that compare fields. `check` reports paths relative to the value, like `nodes[3].id`. */
export function refine<T>(
  decoder: Decoder<T>,
  check: (value: T) => readonly Problem[],
): Decoder<T> {
  return (value, path, problems) => {
    const decoded = decoder(value, path, problems);
    if (decoded !== undefined) {
      for (const problem of check(decoded)) {
        reject(problems, path === '' ? problem.path : `${path}.${problem.path}`, problem.code);
      }
    }
    return decoded;
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isKeyPart(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'number';
}

function reject(problems: Problem[], path: string, code: ProblemCode): undefined {
  problems.push({ path, code });
}

/** A file may use an API key as the name of a field, and paths end up in reports and errors. */
export function fieldPath(parent: string, key: string): string {
  const name = redactApiKeys(key);
  if (!/^[A-Za-z_]\w*$/.test(name)) return `${parent}[${JSON.stringify(name)}]`;
  return parent === '' ? name : `${parent}.${name}`;
}
