import { type Locale, translate } from '../i18n/translate';

interface TopicQuestionProps {
  readonly locale: Locale;
  /** The value of `data-topic-panel`. */
  readonly question: 'delete-topic' | 'replace-map';
  readonly title: string;
  readonly text: string;
  readonly confirm: string;
  readonly isBusy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** Asks in place, before anything disappears. */
export function TopicQuestion(props: TopicQuestionProps) {
  const { locale, question, title, text, confirm, isBusy, onConfirm, onCancel } = props;
  return (
    <div
      role="alertdialog"
      className="intake-question"
      aria-labelledby="topic-question-title"
      aria-describedby="topic-question-text"
      tabIndex={-1}
      data-topic-panel={question}
    >
      <h3 id="topic-question-title">{title}</h3>
      <p id="topic-question-text">{text}</p>
      <div className="intake-buttons">
        <button
          type="button"
          data-action="confirm-panel"
          aria-disabled={isBusy}
          onClick={onConfirm}
        >
          {confirm}
        </button>
        <button type="button" data-action="cancel-panel" onClick={onCancel}>
          {translate(locale, 'topics.cancel')}
        </button>
      </div>
    </div>
  );
}
