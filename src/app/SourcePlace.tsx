import type { Topic } from '../domain/knowledge/subject';
import { type Locale, translate } from '../i18n/translate';

interface SourcePlaceProps {
  readonly locale: Locale;
  readonly topic: Topic | null;
}

/** The slide or page of the student's file. Nothing for texts that did not come from one. */
export function SourcePlace({ locale, topic }: SourcePlaceProps) {
  if (topic?.place === undefined) return null;
  return (
    <p className="hint" data-source-place="">
      {translate(locale, 'details.source', { place: topic.place[locale] })}
    </p>
  );
}
