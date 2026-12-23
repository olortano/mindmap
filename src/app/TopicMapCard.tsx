import { type ListedTopic, topicName, topicStatus } from '../domain/course/topic';
import { isOnDevice, type ProviderSettings } from '../domain/tutor/provider';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { TopicsPanel } from './app-state';
import { receiverText } from './intake-text';
import { Notice } from './Notice';
import { TopicQuestion } from './TopicQuestion';
import { mapFailureText, mapMadeText } from './topic-text';
import type { TopicJob, TopicResult } from './topic-work';
import type { TopicControls } from './use-topics';

interface TopicMapCardProps {
  readonly locale: Locale;
  readonly topic: ListedTopic;
  readonly topics: readonly ListedTopic[];
  readonly panel: TopicsPanel | null;
  readonly result: TopicResult | null;
  readonly controls: TopicControls;
  readonly now: number;
  readonly onOpenMap: () => void;
  readonly onOpenProvider: () => void;
  readonly onClosePanel: () => void;
}

export function TopicMapCard(props: TopicMapCardProps) {
  const { locale, topic, topics, panel, result, controls, now } = props;
  const { onOpenMap, onOpenProvider, onClosePanel } = props;
  const { provider, isOnline, makeMap } = controls;
  const { job } = controls.work;
  const { map } = topic;
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);

  const isBusy = job.name !== 'idle';
  const question = panel?.type === 'confirm' && panel.question === 'replace-map' ? panel : null;
  const hasFiles = topic.files.length > 0;
  const other = isBusy && topics.find(({ id }) => id === job.topicId && id !== topic.id);
  const isModelWorking = job.name === 'model' && job.topicId === topic.id;

  return (
    <section
      className="organizer-card"
      aria-labelledby="topic-map-title"
      data-map-made-by={map?.madeBy}
    >
      <h3 id="topic-map-title">{t('topics.map')}</h3>
      {map !== null && (
        <div className="topic-map-made">
          <button
            type="button"
            className="primary"
            data-action="open-topic-map"
            aria-describedby="topic-map-made"
            onClick={onOpenMap}
          >
            {t('topics.map.open')}
          </button>
          <p id="topic-map-made" className="hint">
            {mapMadeText(map, locale, now)}
          </p>
        </div>
      )}
      {topicStatus(topic) === 'outdated' && (
        <p className="topic-map-changed">▲ {t('topics.map.changed')}</p>
      )}
      {result?.type === 'map-failed' && (
        <div data-map-failure={result.failure.status}>
          <Alert>{mapFailureText(result.failure, map !== null, locale)}</Alert>
        </div>
      )}
      {!hasFiles && <p className="hint">{t('topics.map.needsFiles')}</p>}
      {other && <p className="hint">{t('topics.map.busy', { name: topicName(other) })}</p>}
      {question !== null && (
        <TopicQuestion
          locale={locale}
          question="replace-map"
          title={t('topics.replace.title')}
          text={t('topics.replace.text')}
          confirm={t('topics.replace.confirm')}
          isBusy={isBusy}
          onConfirm={() => makeMap(topic, question.madeBy, true)}
          onCancel={onClosePanel}
        />
      )}
      {hasFiles && question === null && (
        <>
          <div className="topic-maker">
            <button
              type="button"
              className={map === null ? 'primary' : undefined}
              data-action="make-device-map"
              aria-describedby="device-map-hint"
              aria-disabled={isBusy}
              onClick={() => makeMap(topic, 'device')}
            >
              {t('topics.map.device')}
            </button>
            <p id="device-map-hint" className="hint">
              {t('topics.map.deviceHint')}
            </p>
          </div>
          {isModelWorking ? (
            <ModelProgress locale={locale} job={job} onCancel={controls.cancelMap} />
          ) : provider === null ? (
            <button
              type="button"
              className="quiet"
              data-action="open-provider"
              onClick={onOpenProvider}
            >
              {t('intake.noProvider.open')}
            </button>
          ) : (
            <ModelMaker
              locale={locale}
              provider={provider}
              isOnline={isOnline}
              isBusy={isBusy}
              onMake={() => makeMap(topic, 'model')}
              onOpenProvider={onOpenProvider}
            />
          )}
        </>
      )}
    </section>
  );
}

interface ModelMakerProps {
  readonly locale: Locale;
  readonly provider: ProviderSettings;
  readonly isOnline: boolean;
  readonly isBusy: boolean;
  readonly onMake: () => void;
  readonly onOpenProvider: () => void;
}

/** Says who gets the text before the button that sends it. */
function ModelMaker(props: ModelMakerProps) {
  const { locale, provider, isOnline, isBusy, onMake, onOpenProvider } = props;
  const name = receiverText(provider, locale);
  const place = isOnDevice(provider) ? 'device' : isOnline ? 'cloud' : 'offline';
  const texts = {
    device: translate(locale, 'intake.notice.device'),
    cloud: `${translate(locale, 'intake.notice.cloud', { name })} ${translate(locale, 'topics.map.waits')}`,
    offline: translate(locale, 'topics.map.offline', { name }),
  };
  return (
    <div className="topic-maker">
      <div className="intake-buttons">
        <button
          type="button"
          data-action="make-model-map"
          aria-describedby="model-map-receiver"
          aria-disabled={isBusy || place === 'offline'}
          onClick={onMake}
        >
          {translate(locale, 'topics.map.model')}
        </button>
        <span className="badge intake-badge" data-provider-place={place}>
          {translate(locale, `intake.provider.${place === 'device' ? 'device' : 'cloud'}`, {
            name,
          })}
        </span>
        <button
          type="button"
          className="quiet"
          data-action="open-provider"
          onClick={onOpenProvider}
        >
          {translate(locale, 'intake.changeProvider')}
        </button>
      </div>
      <div id="model-map-receiver">
        <Notice kind={place}>{texts[place]}</Notice>
      </div>
    </div>
  );
}

interface ModelProgressProps {
  readonly locale: Locale;
  readonly job: Extract<TopicJob, { readonly name: 'model' }>;
  readonly onCancel: () => void;
}

function ModelProgress({ locale, job, onCancel }: ModelProgressProps) {
  const { provider, finished, total } = job;
  const text = progressText(job, locale);
  return (
    <div className="topic-maker">
      <p>
        <strong>{text}</strong>{' '}
        {translate(locale, 'topics.map.progressText', { name: receiverText(provider, locale) })}
      </p>
      <div className="intake-progress">
        <div
          role="progressbar"
          className="intake-progress-bar"
          aria-label={translate(locale, 'topics.map')}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={finished}
          aria-valuetext={text}
          data-progress={`${finished}/${total}`}
        >
          <div style={{ width: `${(100 * finished) / total}%` }} />
        </div>
        <button type="button" data-action="cancel-model-map" onClick={onCancel}>
          {translate(locale, 'topics.map.cancel')}
        </button>
      </div>
    </div>
  );
}

/** The part being written, and not the number of finished ones. */
export function progressText(
  { finished, total }: ModelProgressProps['job'],
  locale: Locale,
): string {
  return translate(locale, 'topics.map.progress', { part: Math.min(finished + 1, total), total });
}
