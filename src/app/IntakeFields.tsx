import { createContext, type ReactNode, useContext, useState } from 'react';
import type { IntakeProblem } from '../domain/kb-intake/review-intake';
import type { LocalizedText, SourceRef } from '../domain/knowledge/subject';
import { LOCALES, type Locale, translate } from '../i18n/translate';
import { fieldText, problemText } from './intake-text';

interface ItemForm {
  readonly locale: Locale;
  /** Those of the item that is open. */
  readonly problems: readonly IntakeProblem[];
}

export const ItemFormContext = createContext<ItemForm>({ locale: 'pl', problems: [] });

const NOT_WRITTEN: readonly IntakeProblem['code'][] = ['missing', 'blank', 'empty-list'];

/** A field that is only blank is no mistake: a new item would open full of them. */
function useMistakes(field: string): readonly string[] {
  const { locale, problems } = useContext(ItemFormContext);
  return problems
    .filter(({ code, place }) => place?.field === field && !NOT_WRITTEN.includes(code))
    .map((problem) => problemText(problem, 'full', locale));
}

const domId = (field: string) => `intake-${field.replace(/[^A-Za-z0-9]+/g, '-')}`;

export function Mistakes({ field }: { readonly field: string }) {
  const mistakes = useMistakes(field);
  if (mistakes.length === 0) return null;
  return (
    <div id={`${domId(field)}-error`} className="field-error" data-field-error={field}>
      {mistakes.map((text) => (
        <p key={text}>◆ {text}</p>
      ))}
    </div>
  );
}

interface FieldProps {
  /** The path in the item, as in `IntakePlace`. */
  readonly field: string;
  readonly label?: string;
  readonly hint?: string;
}

function Field({ field, label, hint, children }: FieldProps & { readonly children: ReactNode }) {
  const { locale } = useContext(ItemFormContext);
  return (
    <div className="field">
      <label htmlFor={domId(field)}>{label ?? fieldText(field, locale)}</label>
      {children}
      {hint !== undefined && (
        <p id={`${domId(field)}-hint`} className="hint">
          {hint}
        </p>
      )}
      <Mistakes field={field} />
    </div>
  );
}

function useControl({ field, hint }: FieldProps) {
  const isInvalid = useMistakes(field).length > 0;
  const described = [
    ...(hint === undefined ? [] : [`${domId(field)}-hint`]),
    ...(isInvalid ? [`${domId(field)}-error`] : []),
  ];
  return {
    id: domId(field),
    'data-field': field,
    'aria-invalid': isInvalid,
    'aria-describedby': described.length === 0 ? undefined : described.join(' '),
  };
}

interface TextFieldProps extends FieldProps {
  readonly value: string;
  readonly rows?: number;
  readonly isCode?: boolean;
  readonly language?: Locale;
  readonly onChange: (value: string) => void;
}

export function TextField(props: TextFieldProps) {
  const { value, rows, isCode = false, language, onChange } = props;
  const shared = {
    ...useControl(props),
    className: isCode ? 'text-field is-code' : 'text-field',
    autoComplete: 'off',
    spellCheck: !isCode,
    lang: language,
    value,
  };
  return (
    <Field {...props}>
      {rows === undefined ? (
        <input
          {...shared}
          type="text"
          onChange={({ currentTarget }) => onChange(currentTarget.value)}
        />
      ) : (
        <textarea
          {...shared}
          rows={rows}
          onChange={({ currentTarget }) => onChange(currentTarget.value)}
        />
      )}
    </Field>
  );
}

interface TextPairProps extends FieldProps {
  readonly value: LocalizedText;
  readonly rows?: number;
  readonly onChange: (value: LocalizedText) => void;
}

/** Polish and English side by side, because the knowledge base needs both. */
export function TextPair({ field, label, value, onChange, ...props }: TextPairProps) {
  return (
    <div className="field-pair">
      {LOCALES.toReversed().map((language) => (
        <TextField
          {...props}
          key={language}
          field={`${field}.${language}`}
          {...(label === undefined ? {} : { label: `${label} (${language.toUpperCase()})` })}
          language={language}
          value={value[language]}
          onChange={(text) => onChange({ ...value, [language]: text })}
        />
      ))}
    </div>
  );
}

interface SelectFieldProps extends FieldProps {
  readonly value: string;
  readonly options: readonly { readonly id: string; readonly name: string }[];
  readonly onChange: (value: string) => void;
}

export function SelectField(props: SelectFieldProps) {
  const { value, options, onChange } = props;
  const control = useControl(props);
  return (
    <Field {...props}>
      <div className="select">
        <select
          {...control}
          className="text-field"
          value={value}
          onChange={({ currentTarget }) => onChange(currentTarget.value)}
        >
          {options.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
    </Field>
  );
}

interface NumberFieldProps extends FieldProps {
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
}

/** Keeps what was typed, such as `0,` on the way to `0,5`, for as long as it means the value. */
export function NumberField(props: NumberFieldProps) {
  const { value, onChange } = props;
  const { locale } = useContext(ItemFormContext);
  const [typed, setTyped] = useState('');
  const text = readNumber(typed) === value ? typed : numberText(value, locale);
  const control = useControl(props);
  return (
    <Field {...props}>
      <input
        {...control}
        className="text-field is-code"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={({ currentTarget }) => {
          setTyped(currentTarget.value);
          onChange(readNumber(currentTarget.value));
        }}
      />
    </Field>
  );
}

function readNumber(text: string): number | null {
  const plain = text.trim().replace(',', '.').replace('−', '-');
  return /^-?\d+(?:\.\d*)?$/.test(plain) ? Number(plain) : null;
}

function numberText(value: number | null, locale: Locale): string {
  if (value === null) return '';
  return locale === 'pl' ? String(value).replace('.', ',') : String(value);
}

interface SourceFieldProps {
  readonly source: SourceRef;
  readonly onChange: (source: SourceRef) => void;
}

export function SourceField({ source, onChange }: SourceFieldProps) {
  const { locale } = useContext(ItemFormContext);
  return (
    <TextField
      field="sourceRef.note"
      rows={2}
      hint={translate(locale, 'intake.hint.source')}
      value={source.note}
      onChange={(note) => onChange({ ...source, note })}
    />
  );
}

interface LinkFieldProps {
  readonly field: string;
  readonly label: string;
  readonly empty: string;
  readonly options: readonly { readonly id: string; readonly name: string }[];
  readonly linked: ReadonlySet<string>;
  readonly onChange: (id: string, isLinked: boolean) => void;
}

export function LinkField({ field, label, empty, options, linked, onChange }: LinkFieldProps) {
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      {options.length === 0 && <p className="hint">{empty}</p>}
      <div className="chip-row">
        {options.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            className="link-chip"
            data-field={field}
            data-link={id}
            aria-pressed={linked.has(id)}
            onClick={() => onChange(id, !linked.has(id))}
          >
            {name}
          </button>
        ))}
      </div>
      <Mistakes field={field} />
    </fieldset>
  );
}
