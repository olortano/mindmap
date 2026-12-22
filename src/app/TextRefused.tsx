import { type Locale, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { MAX_LINES, MAX_TEXT_BYTES, type TextRefusal } from './calendar-text';

interface TextRefusedProps {
  readonly locale: Locale;
  readonly refusal: TextRefusal | null;
}

export function TextRefused({ locale, refusal }: TextRefusedProps) {
  if (refusal === null) return null;
  const limits = { size: MAX_TEXT_BYTES / 1024, lines: MAX_LINES };
  return (
    <div data-text-refusal={refusal}>
      <Alert>{translate(locale, `import.refusal.${refusal}`, limits)}</Alert>
    </div>
  );
}
