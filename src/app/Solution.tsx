import type { Ref } from 'react';
import type { Task } from '../domain/exercises/task';
import { type Locale, translate } from '../i18n/translate';
import { acceptedText, solutionTexts } from './exercise-text';

interface SolutionProps {
  readonly locale: Locale;
  readonly task: Task;
  readonly blockRef?: Ref<HTMLElement>;
}

export function Solution({ locale, task, blockRef }: SolutionProps) {
  const title = translate(locale, 'exercise.solutionTitle');
  return (
    <section
      ref={blockRef}
      tabIndex={-1}
      className="solution"
      data-solution={task.variant}
      aria-label={title}
    >
      <h3>{title}</h3>
      <ol>
        {solutionTexts(task, locale).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      <p>{acceptedText(task, locale)}</p>
    </section>
  );
}
