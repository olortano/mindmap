import { type FormEvent, type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import { MAX_TITLE_LENGTH } from '../domain/course/topic';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { type SubjectNameProblem, subjectNameProblem } from './topic-work';
import type { TopicControls } from './use-topics';

interface NewSubjectScreenProps {
  readonly locale: Locale;
  readonly subjects: readonly StudySubject[];
  readonly controls: TopicControls;
  readonly onEscape: () => void;
}

export function NewSubjectScreen({ locale, subjects, controls, onEscape }: NewSubjectScreenProps) {
  const { work, createSubject } = controls;
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<SubjectNameProblem | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const t = (key: MessageKey) => translate(locale, key);

  useLayoutEffect(() => field.current?.focus(), []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = subjectNameProblem(name, subjects);
    setProblem(found);
    if (found === null) createSubject(name);
    else field.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    // The app leaves Escape alone in a field, but this page is one field.
    event.preventDefault();
    onEscape();
  }

  return (
    <form className="organizer-card new-subject" noValidate onKeyDown={onKeyDown} onSubmit={submit}>
      <div className="field">
        <label htmlFor="subject-name">{t('newSubject.name')}</label>
        <input
          ref={field}
          id="subject-name"
          type="text"
          className="text-field"
          data-action="subject-name"
          aria-invalid={problem !== null}
          aria-describedby={problem === null ? 'subject-name-hint' : 'subject-name-problem'}
          maxLength={MAX_TITLE_LENGTH}
          autoComplete="off"
          value={name}
          onChange={({ currentTarget }) => {
            setName(currentTarget.value);
            setProblem(null);
          }}
        />
        {problem !== null && (
          <p id="subject-name-problem" className="field-error" data-problem={problem}>
            ▲ {t(`newSubject.problem.${problem}`)}
          </p>
        )}
        <p id="subject-name-hint" className="hint">
          {t('newSubject.nameHint')}
        </p>
      </div>
      {work.result?.type === 'not-saved' && <Alert>{t('newSubject.notSaved')}</Alert>}
      <button
        type="submit"
        className="primary"
        data-action="create-subject"
        aria-disabled={work.job.name !== 'idle'}
      >
        {t('newSubject.create')}
      </button>
    </form>
  );
}
