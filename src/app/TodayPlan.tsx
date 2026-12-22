import { useEffect, useRef } from 'react';
import type { Subject } from '../domain/knowledge/subject';
import type { StudyCheck } from '../domain/organizer/entry';
import { MINUTES_PER_TASK, type StudyTask } from '../domain/organizer/plan';
import { type Locale, translate } from '../i18n/translate';
import { CheckBox } from './CheckBox';
import { Glyph } from './Glyph';
import type { OrganizerMessage } from './organizer-state';
import { REASONS, taskMeta, taskTitle } from './organizer-text';
import type { OrganizerView } from './organizer-view';

interface TodayPlanProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
  readonly view: OrganizerView;
  readonly message: OrganizerMessage | null;
  readonly reviewed: string | null;
  readonly onCheck: (check: StudyCheck, isDone: boolean) => void;
  readonly onOpen: (task: StudyTask) => void;
}

export function TodayPlan(props: TodayPlanProps) {
  const { locale, subjects, view, message, reviewed, onCheck, onOpen } = props;
  const { plan, today } = view;

  // A ticked task moves to the end of the list, and an element that moves loses the focus.
  const list = useRef<HTMLOListElement>(null);
  const changed = message?.type === 'checked' || message?.type === 'unchecked' ? message : null;
  const shown = useRef(changed);
  useEffect(() => {
    if (changed === shown.current) return;
    shown.current = changed;
    if (changed === null || document.activeElement !== document.body) return;
    const rows = [...(list.current?.children ?? [])] as HTMLElement[];
    const row = rows.find(({ dataset }) => dataset.taskId === changed.check.taskId);
    row?.querySelector('input')?.focus({ preventScroll: true });
  }, [changed]);

  return (
    <section className="organizer-card">
      <div className="card-heading">
        <h2>{translate(locale, 'plan.title')}</h2>
        {plan.length > 0 && (
          <p className="card-count">
            {translate(locale, 'plan.total', {
              count: plan.length,
              minutes: plan.length * MINUTES_PER_TASK,
            })}
          </p>
        )}
      </div>
      {reviewed !== null && <p>{reviewed}</p>}
      {plan.length === 0 ? (
        <p data-plan>{translate(locale, 'plan.empty')}</p>
      ) : (
        <ol ref={list} className="rows" data-plan>
          {plan.map((task) => (
            <li key={task.id} className="row task" data-task-id={task.id} data-done={task.isDone}>
              <CheckBox
                action="check-task"
                label={translate(locale, 'organizer.done', {
                  name: taskTitle(task, subjects, locale),
                })}
                isChecked={task.isDone}
                onToggle={() => onCheck({ day: today, taskId: task.id }, !task.isDone)}
              />
              <TaskName
                title={taskTitle(task, subjects, locale)}
                meta={taskMeta(task, today, locale)}
                onOpen={task.topic === null ? null : () => onOpen(task)}
              />
              <span className="badge" data-reason={task.reason}>
                <Glyph>{REASONS[task.reason].glyph}</Glyph>
                {translate(locale, REASONS[task.reason].label)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

interface TaskNameProps {
  readonly title: string;
  readonly meta: string;
  readonly onOpen: (() => void) | null;
}

function TaskName({ title, meta, onOpen }: TaskNameProps) {
  const text = (
    <>
      <span className="row-title">{title}</span>
      <span className="row-meta">{meta}</span>
    </>
  );
  if (onOpen === null) return <p className="task-name">{text}</p>;
  return (
    <button type="button" className="task-name" data-action="open-task" onClick={onOpen}>
      {text}
    </button>
  );
}
