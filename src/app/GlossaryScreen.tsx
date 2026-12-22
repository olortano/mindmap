import { useEffect, useRef } from 'react';
import { termCardId } from '../domain/cards/cards';
import type { Subject } from '../domain/knowledge/subject';
import { knowledgeState, type ProgressByCard } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { StateBadge } from './StateBadge';

interface GlossaryScreenProps {
  readonly locale: Locale;
  readonly subject: Subject;
  readonly progress: ProgressByCard;
  readonly termId: string | null;
}

export function GlossaryScreen({ locale, subject, progress, termId }: GlossaryScreenProps) {
  const target = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (termId === null) return;
    target.current?.focus({ preventScroll: true });
    target.current?.scrollIntoView({ block: 'center' });
  }, [termId]);

  if (subject.glossary.length === 0) {
    return <p className="lead">{translate(locale, 'glossary.none')}</p>;
  }
  return (
    <>
      <p className="lead">{translate(locale, 'glossary.text')}</p>
      <ul className="terms">
        {subject.glossary.map(({ id, term, definition }) => (
          <li
            key={id}
            ref={id === termId ? target : null}
            className={id === termId ? 'term is-found' : 'term'}
            data-term-id={id}
            tabIndex={-1}
          >
            <div className="term-heading">
              <h2>{term[locale]}</h2>
              <StateBadge
                locale={locale}
                state={knowledgeState(progress.get(termCardId(id)) ?? null)}
              />
            </div>
            <p>{definition[locale]}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
