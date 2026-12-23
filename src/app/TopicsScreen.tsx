import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';
import { type ListedTopic, topicStatus } from '../domain/course/topic';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { TopicsPanel } from './app-state';
import { Glyph } from './Glyph';
import { SubjectFiles } from './SubjectFiles';
import { TopicFiles } from './TopicFiles';
import { TopicForm } from './TopicForm';
import { progressText, TopicMapCard } from './TopicMapCard';
import { TopicQuestion } from './TopicQuestion';
import { focusAfter, type TopicMoment } from './topic-focus';
import { refusalText, resultText, STATUS_GLYPHS, topicStatusText } from './topic-text';
import { useClickGuard } from './use-click-guard';
import type { TopicControls } from './use-topics';

interface TopicsScreenProps {
  readonly locale: Locale;
  /** Of one subject, in their order. */
  readonly topics: readonly ListedTopic[];
  readonly openId: string | null;
  readonly panel: TopicsPanel | null;
  readonly controls: TopicControls;
  readonly now: number;
  readonly onOpen: (topicId: string) => void;
  readonly onOpenMap: (topicId: string) => void;
  readonly onOpenProvider: () => void;
  readonly onClosePanel: () => void;
  readonly onEscape: () => void;
}

export function TopicsScreen(props: TopicsScreenProps) {
  const { locale, topics, openId, panel, controls, onOpen, onClosePanel, onEscape } = props;
  const { job, result } = controls.work;
  const topic = topics.find(({ id }) => id === openId) ?? null;
  const isBusy = job.name !== 'idle';
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);

  // What happened to one topic would be wrong beside another.
  const shown = result?.topicId == null || result.topicId === topic?.id ? result : null;
  const message = shown && resultText(shown, locale);
  const hasTopicFailed = shown?.type === 'not-saved' && shown.what === 'topic';

  const root = useRef<HTMLDivElement>(null);
  const moment: TopicMoment = {
    openId,
    panel,
    job: job.name !== 'idle' && job.topicId === openId ? job.name : 'idle',
    fileCount: topic?.files.length ?? 0,
    isMapMade: result?.type === 'map-made',
  };
  const before = useRef(moment);
  useLayoutEffect(() => {
    const move = focusAfter(before.current, moment);
    const isSameTopic = before.current.openId === openId;
    before.current = moment;
    const find = (selector: string) => root.current?.querySelector<HTMLElement>(selector);
    if (move !== null && (move.isAsked || document.activeElement === document.body)) {
      const target = move.selectors.map(find).find((element) => element != null);
      target?.focus();
    }
    // The list stays in view while the page scrolls, so another topic can open above the window.
    const detail = find('[data-open-topic]');
    if (!isSameTopic && detail != null && detail.getBoundingClientRect().top < 0) {
      detail.scrollIntoView({ block: 'start' });
    }
  });

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || panel === null) return;
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    // The app leaves Escape alone in a field, but here it closes what is open from anywhere.
    event.preventDefault();
    onEscape();
  }

  const onClickCapture = useClickGuard();
  /** While it is being saved, the form waits to hear whether that worked. */
  const closePanel = () => {
    if (job.name !== 'saving') onClosePanel();
  };
  const form = panel?.type === 'form' ? panel : null;

  return (
    <div
      ref={root}
      className="topics"
      data-topic-job={job.name}
      data-has-topics={topics.length > 0}
      {...{ onKeyDown, onClickCapture }}
    >
      {/* Stays in place, because a new region is not read out. */}
      <div role="status" className="topics-status">
        {job.name === 'reading' && <p>{t('intake.source.reading')}</p>}
        {job.name === 'device' && <p>{t('topics.message.making')}</p>}
        {job.name === 'model' && <p className="visually-hidden">{progressText(job, locale)}</p>}
        {message && (
          <p className="calendar-message" data-topic-message={shown?.type}>
            {message}
          </p>
        )}
      </div>
      {topic === null && shown?.type === 'file-refused' && (
        <div data-topic-refusal={shown.refusal.code}>
          <Alert>{refusalText(shown.refusal, locale)}</Alert>
        </div>
      )}
      <div>
        <section className="organizer-card topic-list" aria-labelledby="topics-title">
          <div className="topic-list-heading">
            <h2 id="topics-title">{t('nav.topics')}</h2>
            <button
              type="button"
              className={topics.length === 0 ? 'primary' : undefined}
              data-action="new-topic"
              aria-disabled={isBusy}
              onClick={() => controls.openPanel({ type: 'form', topicId: null })}
            >
              {t('topics.add')}
            </button>
          </div>
          {form?.topicId === null && (
            <TopicForm
              locale={locale}
              topic={null}
              isBusy={isBusy}
              hasFailed={hasTopicFailed}
              onSave={(fields) => controls.saveTopic(null, fields)}
              onCancel={closePanel}
            />
          )}
          {topics.length === 0 ? (
            <p className="hint">{t('topics.empty')}</p>
          ) : (
            <ol className="topic-rows">
              {topics.map((row) => (
                <li key={row.id}>
                  <TopicRow
                    locale={locale}
                    topic={row}
                    isOpen={row.id === openId}
                    onOpen={() => {
                      if (row.id !== openId) onOpen(row.id);
                    }}
                  />
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      {topic !== null && (
        <TopicDetail
          {...props}
          key={topic.id}
          topic={topic}
          isBusy={isBusy}
          result={shown}
          onClosePanel={closePanel}
        />
      )}
      <SubjectFiles locale={locale} topics={topics} />
    </div>
  );
}

interface TopicRowProps {
  readonly locale: Locale;
  readonly topic: ListedTopic;
  readonly isOpen: boolean;
  readonly onOpen: () => void;
}

function TopicRow({ locale, topic, isOpen, onOpen }: TopicRowProps) {
  const status = topicStatus(topic);
  return (
    <button
      type="button"
      className="intake-topic topic-row"
      data-topic-id={topic.id}
      data-topic-status={status}
      data-file-count={topic.files.length}
      aria-current={isOpen ? 'true' : undefined}
      onClick={onOpen}
    >
      {topic.label !== '' && <span className="topic-label">{topic.label}</span>}
      <span className="row-title">{topic.title}</span>
      <span className="row-meta">
        <Glyph>{STATUS_GLYPHS[status]}</Glyph> {topicStatusText(topic, locale)}
      </span>
    </button>
  );
}

interface TopicDetailProps extends TopicsScreenProps {
  readonly topic: ListedTopic;
  readonly isBusy: boolean;
  readonly result: TopicControls['work']['result'];
}

function TopicDetail(props: TopicDetailProps) {
  const { locale, topic, topics, panel, controls, isBusy, result, now } = props;
  const { onOpenMap, onOpenProvider, onClosePanel } = props;
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const isEditing = panel?.type === 'form' && panel.topicId === topic.id;
  const isDeleting = panel?.type === 'confirm' && panel.question === 'delete-topic';
  const hasFailed = result?.type === 'not-saved' && result.what === 'topic';
  return (
    <div className="topic-detail" data-open-topic={topic.id}>
      <section className="organizer-card topic-header" aria-labelledby="topic-title">
        <div className="topic-name">
          {topic.label !== '' && <p className="topic-label">{topic.label}</p>}
          <h2 id="topic-title">{topic.title}</h2>
        </div>
        {hasFailed && panel?.type !== 'form' && <Alert>{t('topics.notSaved.topic')}</Alert>}
        {isEditing ? (
          <TopicForm
            locale={locale}
            topic={topic}
            isBusy={isBusy}
            hasFailed={hasFailed}
            onSave={(fields) => controls.saveTopic(topic, fields)}
            onCancel={onClosePanel}
          />
        ) : isDeleting ? (
          <TopicQuestion
            locale={locale}
            question="delete-topic"
            title={t('topics.delete.title', { name: topic.title })}
            text={t('topics.delete.text')}
            confirm={t('topics.delete.confirm')}
            isBusy={isBusy}
            onConfirm={() => controls.deleteTopic(topic)}
            onCancel={onClosePanel}
          />
        ) : (
          <div className="intake-buttons">
            <button
              type="button"
              data-action="edit-topic"
              aria-disabled={isBusy}
              onClick={() => controls.openPanel({ type: 'form', topicId: topic.id })}
            >
              {t('topics.edit')}
            </button>
            <button
              type="button"
              data-action="topic-up"
              aria-disabled={isBusy || topic === topics[0]}
              onClick={() => controls.moveTopic(topic, -1)}
            >
              {t('topics.up')}
            </button>
            <button
              type="button"
              data-action="topic-down"
              aria-disabled={isBusy || topic === topics.at(-1)}
              onClick={() => controls.moveTopic(topic, 1)}
            >
              {t('topics.down')}
            </button>
            <button
              type="button"
              data-action="delete-topic"
              aria-disabled={isBusy}
              onClick={() => controls.openPanel({ type: 'confirm', question: 'delete-topic' })}
            >
              {t('topics.delete')}
            </button>
          </div>
        )}
      </section>
      <TopicFiles
        locale={locale}
        topic={topic}
        result={result}
        isBusy={isBusy}
        controls={controls}
      />
      <TopicMapCard
        locale={locale}
        topic={topic}
        topics={topics}
        panel={panel}
        result={result}
        controls={controls}
        now={now}
        onOpenMap={() => onOpenMap(topic.id)}
        onOpenProvider={onOpenProvider}
        onClosePanel={onClosePanel}
      />
    </div>
  );
}
