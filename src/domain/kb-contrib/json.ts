import { fieldPath, isRecord } from '../decoding/decoder';

/** Undefined when the text is not JSON, because no JSON text means undefined. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export interface JsonString {
  readonly path: string;
  readonly text: string;
}

/** Every text in a JSON value, field names included. */
export function jsonStrings(value: unknown, path = ''): readonly JsonString[] {
  if (typeof value === 'string') return [{ path, text: value }];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => jsonStrings(item, `${path}[${index}]`));
  }
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, item]) => {
    const at = fieldPath(path, key);
    return [{ path: at, text: key }, ...jsonStrings(item, at)];
  });
}
