import type { Subject } from '../domain/knowledge/subject';
import { type Locale, translate } from '../i18n/translate';

interface SubjectOptionsProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
}

/** An empty value stands for no subject. */
export function SubjectOptions({ locale, subjects }: SubjectOptionsProps) {
  return (
    <>
      <option value="">{translate(locale, 'entryForm.noSubject')}</option>
      {subjects.map(({ id, title }) => (
        <option key={id} value={id}>
          {title[locale]}
        </option>
      ))}
    </>
  );
}
