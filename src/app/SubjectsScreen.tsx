import { cardsOf } from '../domain/cards/cards';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { knowledgeState, progressOf } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import type { SavedData } from './session';

interface SubjectsScreenProps {
  readonly locale: Locale;
  readonly saved: SavedData;
  readonly onOpen: (subject: StudySubject) => void;
}

export function SubjectsScreen({ locale, saved, onOpen }: SubjectsScreenProps) {
  return (
    <>
      <p className="lead">{translate(locale, 'app.tagline')}</p>
      <ul className="cards">
        {saved.subjects.map((subject) => (
          <li key={subject.id}>
            <button
              type="button"
              className="card"
              data-subject-id={subject.id}
              onClick={() => onOpen(subject)}
            >
              <span className="card-title">{subject.title[locale]}</span>
              <span className="card-text">{subject.description[locale]}</span>
              <span className="card-meta">
                {translate(locale, 'subjects.mastered', countMastered(saved, subject))}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function countMastered({ progress }: SavedData, subject: StudySubject) {
  const byCard = progressOf(progress, subject.id);
  const states = cardsOf(subject).map(({ id }) => knowledgeState(byCard.get(id) ?? null));
  return { mastered: states.filter((state) => state === 'mastered').length, total: states.length };
}
