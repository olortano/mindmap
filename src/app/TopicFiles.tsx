import { type ListedTopic, MAX_TOPIC_FILES } from '../domain/course/topic';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { LockGlyph } from './Notice';
import { formatText, pagesText, refusalText } from './topic-text';
import type { TopicResult } from './topic-work';
import type { TopicControls } from './use-topics';

interface TopicFilesProps {
  readonly locale: Locale;
  readonly topic: ListedTopic;
  readonly result: TopicResult | null;
  readonly isBusy: boolean;
  readonly controls: TopicControls;
}

export function TopicFiles({ locale, topic, result, isBusy, controls }: TopicFilesProps) {
  const { files } = topic;
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);
  return (
    <section className="organizer-card" aria-labelledby="topic-files-title">
      <h3 id="topic-files-title">{t('topics.files')}</h3>
      {files.length === 0 ? (
        <p className="hint">{t('topics.files.none')}</p>
      ) : (
        <ul className="rows">
          {files.map((file) => {
            const pages = pagesText(file, locale);
            return (
              <li
                key={file.name}
                className="row topic-file"
                data-topic-file={file.name}
                data-format={file.format}
              >
                <span className="topic-format">{formatText(file)}</span>
                <span className="entry-name">
                  <span className="row-title">{file.name}</span>
                  {pages !== null && <span className="row-meta">{pages}</span>}
                </span>
                <button
                  type="button"
                  className="quiet-button"
                  data-action="remove-topic-file"
                  aria-label={t('topics.file.remove', { name: file.name })}
                  aria-disabled={isBusy}
                  onClick={() => controls.removeFile(topic, file.name)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {result?.type === 'file-refused' && (
        <div data-topic-refusal={result.refusal.code}>
          <Alert>{refusalText(result.refusal, locale)}</Alert>
        </div>
      )}
      {result?.type === 'not-saved' && result.what === 'file' && (
        <Alert>{t('topics.notSaved.file')}</Alert>
      )}
      <div className="text-drop">
        <p>{t('topics.file.drop')}</p>
        <div className="intake-buttons">
          <button
            type="button"
            className={files.length === 0 ? 'primary' : undefined}
            data-action="add-topic-file"
            aria-describedby="topic-file-limits"
            aria-disabled={isBusy}
            onClick={() => controls.chooseFile(topic)}
          >
            {t('topics.file.add')}
          </button>
          <span className="badge intake-badge">
            <LockGlyph />
            {t('topics.file.stays')}
          </span>
        </div>
        <p id="topic-file-limits" className="hint">
          {t('topics.file.limits', { count: MAX_TOPIC_FILES })}
        </p>
      </div>
    </section>
  );
}
