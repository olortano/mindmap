import { type ChangeEvent, type ReactNode, useEffect, useRef } from 'react';
import type { ImportPreview, Problem } from '../domain/snapshot/snapshot';
import { LOCALES, type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { ExportState, ImportState } from './data-transfer';
import type { Preference } from './session';
import { THEME_CHOICES, type ThemeChoice } from './theme';

const LANGUAGE_NAMES = { pl: 'Polski', en: 'English' } satisfies Record<Locale, string>;

const PROBLEMS_SHOWN = 20;

const EXPORT_MESSAGES = {
  idle: null,
  saving: 'data.exportSaving',
  saved: 'data.exportSaved',
  failed: null,
} satisfies Record<ExportState, MessageKey | null>;

interface DataScreenProps {
  readonly locale: Locale;
  readonly exporting: ExportState;
  readonly importing: ImportState;
  readonly singleKeys: boolean;
  readonly theme: ThemeChoice;
  readonly onChoose: (preference: Preference) => void;
  readonly onExport: () => void;
  readonly onChooseFile: (file: File) => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly onOpenProvider: () => void;
}

export function DataScreen(props: DataScreenProps) {
  const { locale, exporting, importing, onExport, onChooseFile, onConfirm, onCancel } = props;
  const { singleKeys, theme, onChoose, onOpenProvider } = props;
  const exportMessage = EXPORT_MESSAGES[exporting];
  const fileInput = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLElement>(null);
  const shown = useRef(importing);

  // Each step replaces the buttons of the one before it, so focus moves to what took their place.
  useEffect(() => {
    if (importing === shown.current) return;
    shown.current = importing;
    if (importing.status === 'idle') fileInput.current?.focus();
    else if (importing.status !== 'importing') {
      // A result taller than the window must start at its heading.
      result.current?.focus({ preventScroll: true });
      result.current?.scrollIntoView();
    }
  }, [importing]);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    // Without this, choosing the same file again would not count as a change.
    event.currentTarget.value = '';
    if (file !== undefined) onChooseFile(file);
  }

  return (
    <>
      <section className="organizer-card">
        <h2>{translate(locale, 'settings.look')}</h2>
        <div className="actions">
          <fieldset className="toggle">
            <legend className="visually-hidden">{translate(locale, 'theme.label')}</legend>
            {THEME_CHOICES.map((option) => (
              <button
                key={option}
                type="button"
                data-theme-choice={option}
                aria-pressed={option === theme}
                onClick={() => onChoose({ theme: option })}
              >
                {translate(locale, `theme.${option}`)}
              </button>
            ))}
          </fieldset>
          <fieldset className="toggle">
            <legend className="visually-hidden">{translate(locale, 'language.label')}</legend>
            {LOCALES.toReversed().map((option) => (
              <button
                key={option}
                type="button"
                lang={option}
                aria-pressed={option === locale}
                onClick={() => onChoose({ locale: option })}
              >
                {LANGUAGE_NAMES[option]}
              </button>
            ))}
          </fieldset>
        </div>
      </section>
      <section className="panel">
        <h2>{translate(locale, 'settings.provider')}</h2>
        <p>{translate(locale, 'settings.providerText')}</p>
        <button type="button" data-action="open-provider" onClick={onOpenProvider}>
          {translate(locale, 'tutor.openProvider')}
        </button>
      </section>
      <section className="panel" data-export={exporting}>
        <h2>{translate(locale, 'data.exportTitle')}</h2>
        <p>{translate(locale, 'data.exportText')}</p>
        <p>{translate(locale, 'data.apiKeys')}</p>
        <p>{translate(locale, 'data.intakeDraft')}</p>
        <button
          type="button"
          className="primary"
          data-action="export"
          aria-disabled={exporting === 'saving'}
          onClick={onExport}
        >
          {translate(locale, 'data.export')}
        </button>
        <p role="status">{exportMessage && translate(locale, exportMessage)}</p>
        {exporting === 'failed' && <Alert>{translate(locale, 'data.exportFailed')}</Alert>}
      </section>
      <section className="panel" data-import={importing.status}>
        <h2>{translate(locale, 'data.importTitle')}</h2>
        <p>{translate(locale, 'data.importText')}</p>
        <label className="file-button">
          {translate(locale, 'data.import')}
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            disabled={importing.status === 'importing'}
            onChange={chooseFile}
          />
        </label>
        <ImportResult
          locale={locale}
          importing={importing}
          resultRef={result}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </section>
      <section className="panel">
        <h2>{translate(locale, 'singleKeys.title')}</h2>
        <p id="single-keys-text">{translate(locale, 'singleKeys.text')}</p>
        <fieldset className="toggle" aria-describedby="single-keys-text">
          <legend className="visually-hidden">{translate(locale, 'singleKeys.title')}</legend>
          {[true, false].map((option) => (
            <button
              key={String(option)}
              type="button"
              data-single-keys={option}
              aria-pressed={option === singleKeys}
              onClick={() => onChoose({ singleKeys: option })}
            >
              {translate(locale, option ? 'singleKeys.on' : 'singleKeys.off')}
            </button>
          ))}
        </fieldset>
      </section>
      <p className="attribution">{translate(locale, 'data.attribution')}</p>
    </>
  );
}

interface ImportResultProps extends Pick<DataScreenProps, 'locale' | 'onConfirm' | 'onCancel'> {
  readonly importing: ImportState;
  readonly resultRef: React.RefObject<HTMLElement | null>;
}

function ImportResult({ locale, importing, resultRef, onConfirm, onCancel }: ImportResultProps) {
  const region = (label: MessageKey, children: ReactNode) => (
    <section ref={resultRef} tabIndex={-1} className="result" aria-label={translate(locale, label)}>
      {children}
    </section>
  );
  switch (importing.status) {
    case 'idle':
      return null;
    case 'done':
      return region('data.importDone', <p>{translate(locale, 'data.importDone')}</p>);
    case 'failed': {
      const message = importing.during === 'check' ? 'data.importCheckFailed' : 'data.importFailed';
      return region(message, <Alert>{translate(locale, message)}</Alert>);
    }
    case 'rejected':
      return region(
        'data.importRejected',
        <>
          <Alert>{translate(locale, 'data.importRejected')}</Alert>
          <FileName name={importing.fileName} />
          <p>{translate(locale, 'data.importRejectedText')}</p>
          <ProblemList locale={locale} problems={importing.problems} />
        </>,
      );
    case 'ready':
    case 'importing': {
      const isWriting = importing.status === 'importing';
      return region(
        'data.previewTitle',
        <>
          <h3>{translate(locale, 'data.previewTitle')}</h3>
          <FileName name={importing.fileName} />
          <p>
            <strong>{translate(locale, 'data.importNotSaved')}</strong>
          </p>
          <PreviewTable locale={locale} preview={importing.preview} />
          <p>{translate(locale, 'data.importKeeps')}</p>
          <ReplacedSets locale={locale} titles={importing.preview.replacedSets} />
          <div className="actions">
            <button
              type="button"
              className="primary"
              data-action="confirm-import"
              aria-disabled={isWriting}
              onClick={onConfirm}
            >
              {translate(locale, 'data.importConfirm')}
            </button>
            <button
              type="button"
              data-action="cancel-import"
              aria-disabled={isWriting}
              onClick={onCancel}
            >
              {translate(locale, 'data.importCancel')}
            </button>
          </div>
          <p role="status">{isWriting && translate(locale, 'data.importing')}</p>
        </>,
      );
    }
  }
}

interface ReplacedSetsProps {
  readonly locale: Locale;
  readonly titles: ImportPreview['replacedSets'];
}

function ReplacedSets({ locale, titles }: ReplacedSetsProps) {
  if (titles.length === 0) return null;
  return (
    <div data-replaced-sets={titles.length}>
      <p>
        <strong>{translate(locale, 'data.replacedSets')}</strong>
      </p>
      <ul className="replaced-sets">
        {titles.map((title) => (
          <li key={`${title.pl} ${title.en}`}>{title[locale]}</li>
        ))}
      </ul>
      <p>{translate(locale, 'data.replacedSetsText')}</p>
    </div>
  );
}

function FileName({ name }: { readonly name: string }) {
  return (
    <p>
      <code>{name}</code>
    </p>
  );
}

function ProblemList({ locale, problems }: { locale: Locale; problems: readonly Problem[] }) {
  const hidden = problems.length - PROBLEMS_SHOWN;
  return (
    <>
      <ul className="problems">
        {problems.slice(0, PROBLEMS_SHOWN).map(({ path, code }) => (
          <li key={`${code} ${path}`}>
            {translate(locale, `problem.${code}`)}
            {path === '' ? (
              <span>{translate(locale, 'problem.wholeFile')}</span>
            ) : (
              <code>{path}</code>
            )}
          </li>
        ))}
      </ul>
      {hidden > 0 && <p>{translate(locale, 'data.problemsMore', { count: hidden })}</p>}
    </>
  );
}

function PreviewTable({ locale, preview }: { locale: Locale; preview: ImportPreview }) {
  const rows = [
    { label: 'data.kindSubjects', updated: 0, ...preview.subjects },
    { label: 'data.kindProgress', ...preview.progress },
    { label: 'data.kindAttempts', updated: 0, ...preview.attempts },
    { label: 'data.kindOpenTests', updated: 0, ...preview.openTests },
    { label: 'data.kindEntries', ...preview.entries },
    { label: 'data.kindChecks', updated: 0, ...preview.checks },
    { label: 'data.kindThreads', ...preview.threads },
    { label: 'data.kindDrafts', ...preview.drafts },
    { label: 'data.kindStudySets', ...preview.studySets },
    { label: 'data.kindTopics', ...preview.topics },
    { label: 'data.kindSettings', updated: 0, ...preview.settings },
  ] as const;
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">{translate(locale, 'data.previewKind')}</th>
          <th scope="col">{translate(locale, 'data.previewAdded')}</th>
          <th scope="col">{translate(locale, 'data.previewUpdated')}</th>
          <th scope="col">{translate(locale, 'data.previewKept')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ label, added, updated, kept }) => (
          <tr key={label}>
            <th scope="row">{translate(locale, label)}</th>
            <td>{added}</td>
            <td>{updated}</td>
            <td>{kept}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
