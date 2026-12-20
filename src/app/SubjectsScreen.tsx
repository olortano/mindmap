import type { Subject } from '../domain/knowledge/subject';
import { knowledgeState } from '../domain/progress/topic-progress';
import { type Locale, translate } from '../i18n/translate';
import { findProgress } from './app-state';
import type { SavedData } from './session';

interface SubjectsScreenProps {
  readonly locale: Locale;
  readonly saved: SavedData;
  readonly onOpen: (subject: Subject) => void;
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
              <span className="card-meta">{masteredLabel(locale, saved, subject)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function masteredLabel(locale: Locale, saved: SavedData, subject: Subject): string {
  const mastered = subject.topics.filter(
    (topic) => knowledgeState(findProgress(saved.progress, subject, topic)) === 'mastered',
  );
  return translate(locale, 'subjects.mastered', {
    mastered: mastered.length,
    total: subject.topics.length,
  });
}
