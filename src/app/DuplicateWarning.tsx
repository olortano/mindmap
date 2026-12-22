import type { Subject } from '../domain/knowledge/subject';
import type { Duplicate } from '../domain/organizer/duplicates';
import { type Locale, translate } from '../i18n/translate';
import type { ImportRow } from './calendar-panel';
import { Glyph } from './Glyph';
import { duplicateText } from './organizer-text';

interface DuplicateWarningProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
  readonly duplicate: Duplicate;
  /** The rows of the preview, or none for the form. */
  readonly rows: readonly ImportRow[];
}

export function DuplicateWarning({ locale, subjects, duplicate, rows }: DuplicateWarningProps) {
  return (
    <p className="duplicate" data-duplicate={duplicate.match}>
      <span className="badge">
        <Glyph>▲</Glyph>
        {translate(locale, 'duplicate.badge')}
      </span>{' '}
      {duplicateText(duplicate, rows, subjects, locale)}
    </p>
  );
}
