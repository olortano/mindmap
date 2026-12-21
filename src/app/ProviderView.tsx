import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { AiFailureCode } from '../ai/ask-model';
import type { ProviderSettings } from '../domain/tutor/provider';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import {
  formAccount,
  isCloud,
  type KeyStatus,
  PROVIDER_NAMES,
  type ProviderField,
  type ProviderName,
  settingsOf,
  type TutorAction,
  type TutorScreen,
} from './tutor-state';
import type { KeyResult, TutorControls } from './use-tutor';

/** Product names, the same in every language. */
const BRANDS: Readonly<Record<Exclude<ProviderName, 'custom'>, string>> = {
  openai: 'OpenAI',
  xai: 'xAI',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
  'lm-studio': 'LM Studio',
};

export function providerLabel(provider: ProviderName, locale: Locale): string {
  return provider === 'custom' ? translate(locale, 'provider.custom') : BRANDS[provider];
}

type SettingsMessage = 'saved' | 'not-saved' | readonly ProviderField[] | null;
type TestResult = 'idle' | 'testing' | 'ok' | AiFailureCode;

interface ProviderViewProps {
  readonly locale: Locale;
  readonly screen: TutorScreen;
  readonly saved: ProviderSettings | null;
  readonly keyStatus: KeyStatus;
  readonly controls: TutorControls;
  readonly onAction: (action: TutorAction) => void;
}

export function ProviderView({
  locale,
  screen,
  saved,
  keyStatus,
  controls,
  onAction,
}: ProviderViewProps) {
  const { form } = screen;
  const account = formAccount(form);
  const [apiKey, setApiKey] = useState('');
  const [settingsMessage, setSettingsMessage] = useState<SettingsMessage>(null);
  const [keyMessage, setKeyMessage] = useState<KeyResult | 'empty' | null>(null);
  const [test, setTest] = useState<TestResult>('idle');
  const testing = useRef<AbortController | null>(null);
  useEffect(() => () => testing.current?.abort(), []);

  const invalid = Array.isArray(settingsMessage) ? settingsMessage : [];
  const showsKey = form.provider === 'custom' || isCloud(form.provider);
  const t = (key: MessageKey) => translate(locale, key);

  function choose(provider: ProviderName) {
    if (provider === form.provider) return;
    testing.current?.abort();
    setApiKey('');
    setSettingsMessage(null);
    setKeyMessage(null);
    setTest('idle');
    onAction({ type: 'choose-provider', provider, saved });
  }

  function edit(field: ProviderField, value: string) {
    setSettingsMessage(null);
    setTest('idle');
    onAction({ type: 'edit-form', field, value });
  }

  async function saveSettings() {
    const reading = settingsOf(form);
    if (!reading.ok) {
      setSettingsMessage(reading.fields);
      return;
    }
    setSettingsMessage((await controls.saveSettings(reading.settings)) ? 'saved' : 'not-saved');
  }

  async function changeKey(change: 'save' | 'remove') {
    if (account === null) {
      setKeyMessage('invalid-account');
      return;
    }
    if (change === 'save' && apiKey.trim() === '') {
      setKeyMessage('empty');
      return;
    }
    const result =
      change === 'save'
        ? await controls.saveKey(account, apiKey)
        : await controls.removeKey(account);
    if (result === 'saved') setApiKey('');
    setKeyMessage(result);
  }

  async function testConnection() {
    const reading = settingsOf(form);
    if (!reading.ok) {
      setSettingsMessage(reading.fields);
      return;
    }
    testing.current?.abort();
    const controller = new AbortController();
    testing.current = controller;
    setTest('testing');
    const result = await controls.test(reading.settings, apiKey, controller.signal);
    if (!controller.signal.aborted) setTest(result);
  }

  return (
    <section className="tutor-provider" aria-labelledby="provider-title">
      <div className="tutor-heading">
        <h2 id="provider-title" tabIndex={-1} data-view-title>
          {t('provider.title')}
        </h2>
        <p className="hint">{t('provider.text')}</p>
      </div>

      <div className="provider-choices">
        {[
          { legend: t('provider.cloud'), names: PROVIDER_NAMES.filter(isCloud) },
          {
            legend: t('provider.local'),
            names: PROVIDER_NAMES.filter((name) => !isCloud(name)),
          },
        ].map(({ legend, names }) => (
          <fieldset key={legend} className="provider-group">
            <legend>{legend}</legend>
            <div className="chip-row">
              {names.map((name) => (
                <button
                  key={name}
                  type="button"
                  data-provider-choice={name}
                  aria-pressed={name === form.provider}
                  onClick={() => choose(name)}
                >
                  {providerLabel(name, locale)}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
      </div>

      <div className="provider-fields">
        <Field
          id="provider-model"
          label={t('provider.model')}
          hint={t('provider.modelHint')}
          error={invalid.includes('model') ? 'model' : null}
          locale={locale}
        >
          <input
            id="provider-model"
            className="text-field"
            type="text"
            data-action="provider-model"
            placeholder={t('provider.modelPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            aria-invalid={invalid.includes('model')}
            aria-describedby="provider-model-hint provider-model-error"
            value={form.model}
            onChange={({ currentTarget: { value } }) => edit('model', value)}
          />
        </Field>
        {!isCloud(form.provider) && (
          <Field
            id="provider-base-url"
            label={t('provider.baseUrl')}
            hint={t('provider.baseUrlHint')}
            error={invalid.includes('baseUrl') ? 'baseUrl' : null}
            locale={locale}
          >
            <input
              id="provider-base-url"
              className="text-field"
              type="url"
              data-action="provider-base-url"
              placeholder="https://"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={invalid.includes('baseUrl')}
              aria-describedby="provider-base-url-hint provider-base-url-error"
              value={form.baseUrl}
              onChange={({ currentTarget: { value } }) => edit('baseUrl', value)}
            />
          </Field>
        )}
        <div className="actions">
          <button
            type="button"
            className="primary"
            data-action="save-provider"
            onClick={saveSettings}
          >
            {t('provider.save')}
          </button>
          <button type="button" data-action="test-connection" onClick={testConnection}>
            {t('provider.test')}
          </button>
        </div>
        <p className="hint" role="status" data-test-result={test}>
          {testText(test, locale)}
        </p>
        {settingsMessage === 'saved' && <p data-provider-saved>{t('provider.saved')}</p>}
        {settingsMessage === 'not-saved' && <p className="field-error">{t('provider.notSaved')}</p>}
      </div>

      {showsKey && (
        <div className="provider-fields">
          <Field
            id="api-key"
            label={t('provider.key')}
            hint={t(form.provider === 'custom' ? 'provider.keyHintCustom' : 'provider.keyHint')}
            error={null}
            locale={locale}
          >
            <input
              id="api-key"
              className="text-field"
              type="password"
              data-action="api-key"
              placeholder={t('provider.keyPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              aria-describedby="api-key-hint api-key-status"
              value={apiKey}
              onChange={({ currentTarget: { value } }) => {
                setApiKey(value);
                setKeyMessage(null);
              }}
            />
          </Field>
          <p id="api-key-status" className="hint" data-key-status={keyStatus}>
            {t(`provider.keyStatus.${keyStatus}`)}
          </p>
          <div className="actions">
            <button type="button" data-action="save-key" onClick={() => changeKey('save')}>
              {t('provider.saveKey')}
            </button>
            <button type="button" data-action="remove-key" onClick={() => changeKey('remove')}>
              {t('provider.removeKey')}
            </button>
          </div>
          {keyMessage !== null && (
            <p role="status" data-key-result={keyMessage}>
              {t(`provider.keyResult.${keyMessage}`)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

interface FieldProps {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly error: ProviderField | null;
  readonly locale: Locale;
  readonly children: ReactNode;
}

function Field({ id, label, hint, error, locale, children }: FieldProps) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      <p id={`${id}-hint`} className="hint">
        {hint}
      </p>
      {error !== null && (
        <p id={`${id}-error`} className="field-error" data-provider-error={error}>
          {translate(locale, `provider.error.${error}`)}
        </p>
      )}
    </div>
  );
}

function testText(test: TestResult, locale: Locale): string {
  switch (test) {
    case 'idle':
      return '';
    case 'testing':
      return translate(locale, 'provider.testing');
    case 'ok':
      return translate(locale, 'provider.testOk');
    default:
      return translate(locale, `tutor.failure.${test}`);
  }
}
