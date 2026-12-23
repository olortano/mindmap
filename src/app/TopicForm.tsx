import { type FormEvent, useRef, useState } from 'react';
import { type ListedTopic, MAX_LABEL_LENGTH, MAX_TITLE_LENGTH } from '../domain/course/topic';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { TopicFields } from './use-topics';

interface TopicFormProps {
  readonly locale: Locale;
  /** Null for a new one. */
  readonly topic: ListedTopic | null;
  readonly isBusy: boolean;
  readonly hasFailed: boolean;
  readonly onSave: (fields: TopicFields) => void;
  readonly onCancel: () => void;
}

/** Keeps what was typed until it is saved, so a failed save loses nothing. */
export function TopicForm({ locale, topic, isBusy, hasFailed, onSave, onCancel }: TopicFormProps) {
  const [fields, setFields] = useState<TopicFields>({
    label: topic?.label ?? '',
    title: topic?.title ?? '',
  });
  const [isRejected, setIsRejected] = useState(false);
  const titleField = useRef<HTMLInputElement>(null);
  const t = (key: MessageKey) => translate(locale, key);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    const isBlank = fields.title.trim() === '';
    setIsRejected(isBlank);
    if (isBlank) titleField.current?.focus();
    else onSave(fields);
  }

  return (
    <form
      className="entry-form"
      aria-labelledby="topic-form-title"
      noValidate
      data-topic-panel="form"
      onSubmit={submit}
    >
      <h3 id="topic-form-title">{t(topic === null ? 'topics.form.new' : 'topics.form.edit')}</h3>
      <div className="field">
        <label htmlFor="topic-label">{t('topics.form.label')}</label>
        <input
          id="topic-label"
          type="text"
          className="text-field"
          data-action="topic-label"
          placeholder={t('topics.form.labelExample')}
          maxLength={MAX_LABEL_LENGTH}
          autoComplete="off"
          value={fields.label}
          onChange={({ currentTarget }) => setFields({ ...fields, label: currentTarget.value })}
        />
      </div>
      <div className="field">
        <label htmlFor="topic-title-field">{t('topics.form.title')}</label>
        <input
          ref={titleField}
          id="topic-title-field"
          type="text"
          className="text-field"
          data-action="topic-title"
          aria-invalid={isRejected}
          aria-describedby={isRejected ? 'topic-title-problem' : undefined}
          maxLength={MAX_TITLE_LENGTH}
          autoComplete="off"
          value={fields.title}
          onChange={({ currentTarget }) => {
            setFields({ ...fields, title: currentTarget.value });
            setIsRejected(false);
          }}
        />
        {isRejected && (
          <p id="topic-title-problem" className="field-error">
            ▲ {t('topics.form.noTitle')}
          </p>
        )}
      </div>
      {hasFailed && <Alert>{t('topics.notSaved.topic')}</Alert>}
      <div className="entry-form-buttons">
        <button type="submit" className="primary" data-action="save-topic" aria-disabled={isBusy}>
          {t('topics.form.save')}
        </button>
        <button type="button" data-action="cancel-topic" onClick={onCancel}>
          {t('topics.cancel')}
        </button>
      </div>
    </form>
  );
}
