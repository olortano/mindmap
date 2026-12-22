import type { AiFailureCode } from '../ai/ask-model';
import type { UnfinishedSet } from '../domain/kb-intake/intake-draft';
import type {
  IntakeGate,
  IntakeGateStatus,
  IntakePlace,
  IntakeProblem,
} from '../domain/kb-intake/review-intake';
import type { SourceDocument, SourceFailure } from '../domain/kb-intake/source-document';
import type { LocalizedText } from '../domain/knowledge/subject';
import type { ProviderSettings } from '../domain/tutor/provider';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import type { Delivery, DeliveryFailure } from './intake-delivery';
import { positionOf, topicsInOutline } from './intake-places';
import type { DistillFailure, StoppedRun, StopReason } from './intake-run';
import { providerLabel } from './ProviderView';

/** For a file that was refused and for a pasted transcript. */
export function sourceFailureText({ code, limit }: SourceFailure, locale: Locale): string {
  const values = limit === null ? {} : { limit: new Intl.NumberFormat(locale).format(limit) };
  return translate(locale, `intake.failure.${code}`, values);
}

/** The texts of the Tutor for these speak of a question, and nobody asked one here. */
const NOTES_FAILURES: Partial<Record<AiFailureCode, MessageKey>> = {
  'bad-response': 'intake.failure.bad-response',
  cancelled: 'intake.failure.cancelled',
  offline: 'intake.failure.offline',
  'provider-error': 'intake.failure.provider-error',
  'rate-limited': 'intake.failure.rate-limited',
  refused: 'intake.failure.refused',
  'rejected-request': 'intake.failure.rejected-request',
  timeout: 'intake.failure.timeout',
};

export function distillFailureText(failure: DistillFailure, locale: Locale): string {
  switch (failure.status) {
    case 'ai': {
      const { code } = failure;
      return translate(locale, NOTES_FAILURES[code] ?? `tutor.failure.${code}`);
    }
    case 'unusable-reply': {
      const isCutOff = failure.problems.some(({ code }) => code === 'cut-off');
      return translate(
        locale,
        isCutOff ? 'intake.failure.cut-off' : 'intake.failure.unusable-reply',
      );
    }
    case 'blocked':
      return translate(locale, 'intake.failure.blocked');
  }
}

/** The student did this, so it is no failure. */
export function isCancelled(reason: StopReason): boolean {
  return reason.status === 'ai' && reason.code === 'cancelled';
}

export function stopText(
  { failure, done }: Pick<StoppedRun, 'failure' | 'done'>,
  locale: Locale,
): string {
  const text =
    failure.status === 'unexpected'
      ? translate(locale, 'intake.failure.unexpected')
      : distillFailureText(failure, locale);
  return done.length === 0 ? text : `${text} ${translate(locale, 'intake.failure.parts-kept')}`;
}

export function documentText({ name, format, pages }: SourceDocument, locale: Locale): string {
  if (format === 'transcript') return translate(locale, 'intake.source.transcript');
  if (format !== 'pdf' && format !== 'pptx') return name;
  const key = format === 'pptx' ? 'intake.source.slides' : 'intake.source.pages';
  return `${name} · ${translate(locale, key, { count: pages.length })}`;
}

/** Who gets the material. A service of the student's own is known by its address. */
export function receiverText({ provider, baseUrl }: ProviderSettings, locale: Locale): string {
  return provider === 'custom' ? new URL(baseUrl).host : providerLabel(provider, locale);
}

export const GATE_LOOKS = {
  pending: { glyph: '○', text: 'intake.status.pending' },
  passed: { glyph: '✓', text: 'intake.status.passed' },
  // The name of the gate says it.
  'not-required': { glyph: '✓', text: null },
  incomplete: { glyph: '▲', text: 'intake.status.incomplete' },
  blocked: { glyph: '◆', text: 'intake.status.blocked' },
} satisfies Record<IntakeGateStatus, { glyph: string; text: MessageKey | null }>;

export function gateName({ gate, status }: IntakeGate, locale: Locale): string {
  return translate(
    locale,
    status === 'not-required' ? 'intake.gate.2.optional' : `intake.gate.${gate}`,
  );
}

/** Null when the problems say it all. */
export function gateText(
  { gate, status }: IntakeGate,
  hasDraft: boolean,
  locale: Locale,
): string | null {
  switch (status) {
    case 'passed':
      return translate(locale, `intake.gate.${gate}.passed`);
    case 'not-required':
      return translate(locale, 'intake.gate.2.not-required');
    case 'pending':
      return translate(locale, hasDraft ? 'intake.gate.2.waits' : 'intake.gate.empty');
    case 'incomplete':
    case 'blocked':
      return null;
  }
}

const FIELD_NAMES: Readonly<Record<string, MessageKey>> = {
  title: 'intake.field.title',
  description: 'intake.field.description',
  summary: 'intake.field.summary',
  body: 'intake.field.body',
  parentId: 'intake.field.parentId',
  glossaryIds: 'intake.field.glossaryIds',
  topicId: 'intake.field.topicId',
  question: 'intake.field.question',
  answer: 'intake.field.answer',
  term: 'intake.field.term',
  definition: 'intake.field.definition',
  prompt: 'intake.field.prompt',
  parameters: 'intake.field.parameters',
  'parameters.name': 'intake.field.name',
  'parameters.type': 'intake.field.type',
  'parameters.min': 'intake.field.min',
  'parameters.max': 'intake.field.max',
  'parameters.step': 'intake.field.step',
  'parameters.unit': 'intake.field.unit',
  'answer.formula': 'intake.field.formula',
  'answer.unit': 'intake.field.answerUnit',
  'answer.tolerance.type': 'intake.field.toleranceType',
  'answer.tolerance.value': 'intake.field.tolerance',
  sourceRef: 'intake.field.source',
  'sourceRef.note': 'intake.field.source',
};

/** `question.pl` is "Pytanie (PL)". An unknown field is the whole entry. */
export function fieldText(field: string, locale: Locale): string {
  const [, path = '', language] = /^(.*?)(?:\.(pl|en))?$/.exec(field) ?? [];
  const [, index] = /^parameters\[(\d+)\]/.exec(path) ?? [];
  const key = FIELD_NAMES[path.replace(/\[\d+\]/, '')] ?? 'intake.field.other';
  const name = translate(locale, key);
  if (index !== undefined) {
    const number = Number(index) + 1;
    return path.endsWith(']')
      ? translate(locale, 'intake.field.parameter', { number })
      : translate(locale, 'intake.field.inParameter', { number, name });
  }
  return language === undefined ? name : `${name} (${language.toUpperCase()})`;
}

export function placeText(place: IntakePlace, set: UnfinishedSet, locale: Locale): string {
  const { tab, itemId, field } = place;
  if (tab === 'subject') {
    return `${translate(locale, 'intake.place.subject')}, ${fieldText(field, locale)}`;
  }
  const { flashcards, subject } = set;
  const items = tab === 'map' ? topicsInOutline(subject) : { flashcards, ...subject }[tab];
  const number = positionOf(items, itemId) + 1;
  return `${translate(locale, `intake.place.${tab}`, { number })}, ${fieldText(field, locale)}`;
}

const SHORT_WORDS = 8;
const ID_CODES: readonly IntakeProblem['code'][] = [
  'unknown-reference',
  'own-ancestor',
  'duplicate',
  'id-not-file-name',
  'not-one-root',
];

export function problemText(
  { code, detail }: IntakeProblem,
  length: 'short' | 'full',
  locale: Locale,
): string {
  if (code === 'copied') {
    const words = (detail ?? '').split(' ');
    const isCut = length === 'short' && words.length > SHORT_WORDS;
    const quoted = isCut ? `${words.slice(0, SHORT_WORDS).join(' ')}…` : words.join(' ');
    return translate(locale, 'intake.problem.copied', { words: quoted });
  }
  const text = translate(locale, `intake.problem.${code}`);
  // An id would mean nothing to the student.
  return detail === null || detail === '' || ID_CODES.includes(code)
    ? text
    : `${text.replace(/\.$/, '')}: ${detail}`;
}

/** The other language when this one is still blank. */
export function nameText(name: LocalizedText, locale: Locale): string {
  const filled = [name[locale], name.pl, name.en].find((text) => text.trim() !== '');
  return filled ?? translate(locale, 'intake.unnamed');
}

export function deliveryText(delivery: Delivery, locale: Locale): string {
  switch (delivery.step) {
    case 'asking-for-code':
      return translate(locale, 'intake.github.asking');
    case 'waiting-for-approval':
      return translate(locale, 'intake.github.waiting');
    case 'sending':
      return translate(locale, `intake.sending.${delivery.at}`);
    case 'sent':
      return translate(locale, 'intake.github.sent', { number: delivery.number });
    case 'idle':
    case 'confirming':
    case 'failed':
      return '';
  }
}

/** After the first apply the name is fixed, so another title is no way out any more. */
export function deliveryFailureText(
  code: DeliveryFailure,
  isApplied: boolean,
  locale: Locale,
): string {
  return translate(
    locale,
    code === 'subject-taken' && isApplied
      ? 'intake.github.failure.subject-taken.applied'
      : `intake.github.failure.${code}`,
  );
}
