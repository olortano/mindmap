import { dueAt } from '../domain/fsrs/fsrs-state';
import type { Subject, Topic } from '../domain/knowledge/subject';
import { type KnowledgeState, knowledgeState } from '../domain/progress/topic-progress';
import { type Locale, translate } from '../i18n/translate';
import { findProgress } from './app-state';
import { masteredLabel } from './SubjectsScreen';
import type { SavedData } from './session';
import { formatWhen } from './when';

const STATE_GLYPHS = {
  untouched: '○',
  weak: '△',
  mastered: '●',
} satisfies Record<KnowledgeState, string>;

interface TopicsScreenProps {
  readonly locale: Locale;
  readonly saved: SavedData;
  readonly subject: Subject;
  readonly now: number;
  readonly onOpen: (topic: Topic) => void;
}

export function TopicsScreen({ locale, saved, subject, now, onOpen }: TopicsScreenProps) {
  return (
    <>
      <div className="intro">
        <p className="lead">{subject.description[locale]}</p>
        <p className="card-meta">{masteredLabel(locale, saved, subject)}</p>
      </div>
      <ul className="cards cards-list">
        {subject.topics.map((topic) => {
          const progress = findProgress(saved.progress, subject, topic);
          const state = knowledgeState(progress);
          return (
            <li key={topic.id}>
              <button
                type="button"
                className="card"
                data-topic-id={topic.id}
                onClick={() => onOpen(topic)}
              >
                <span className="card-title">{topic.title[locale]}</span>
                <span className="card-text">{topic.summary[locale]}</span>
                <span className="card-footer">
                  <span className="badge" data-knowledge-state={state}>
                    <span aria-hidden="true">{STATE_GLYPHS[state]}</span>
                    {translate(locale, `knowledge.${state}`)}
                  </span>
                  {progress && (
                    <span className="card-meta">{dueLabel(locale, dueAt(progress.fsrs), now)}</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function dueLabel(locale: Locale, due: number, now: number): string {
  return due <= now
    ? translate(locale, 'topics.dueNow')
    : translate(locale, 'topics.dueLater', { when: formatWhen(locale, due, now) });
}
