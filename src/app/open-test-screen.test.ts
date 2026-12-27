import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { newSubject } from '../domain/course/new-subject';
import type { ProviderSettings } from '../domain/tutor/provider';
import { LOCALES, type Locale } from '../i18n/translate';
import { openTestId, sampleOpenTest, sampleQuestion } from '../testing/sample-open-tests';
import { studySubject } from '../testing/sample-study-set';
import { listed, sampleTopic } from '../testing/sample-topics';
import type { OpenTestPanel } from './app-state';
import { OpenTestScreen } from './OpenTestScreen';
import { NO_TEST, type TestAction, type TestState, updateTest } from './open-test-state';

const OPENAI: ProviderSettings = { provider: 'openai', model: 'some-model', baseUrl: null };
const ignore = () => undefined;
const subject = studySubject();

interface Shown {
  readonly state?: TestState;
  readonly provider?: ProviderSettings | null;
  readonly isOnline?: boolean;
  readonly panel?: OpenTestPanel | null;
  readonly tests?: Parameters<typeof OpenTestScreen>[0]['tests'];
  readonly topics?: Parameters<typeof OpenTestScreen>[0]['topics'];
  readonly of?: typeof subject;
  readonly locale?: Locale;
}

function show(shown: Shown = {}): string {
  const { state = NO_TEST, provider = null, isOnline = true, panel = null } = shown;
  const { tests = [], topics = [], of = subject, locale = 'pl' } = shown;
  return renderToStaticMarkup(
    createElement(OpenTestScreen, {
      locale,
      subject: of,
      topics,
      tests,
      setup: { scopeId: null },
      panel,
      controls: {
        state,
        provider,
        isOnline,
        start: ignore,
        cancel: ignore,
        write: ignore,
        gradeWithModel: ignore,
        compare: ignore,
        judge: ignore,
        next: ignore,
        finish: ignore,
        quit: ignore,
      },
      onSetup: ignore,
      onPanel: ignore,
      onOpenProvider: ignore,
      onOpenTopics: ignore,
      onEscape: ignore,
    }),
  );
}

const FAILURES = ['offline', 'timeout', 'unreachable', 'unusable-reply'] as const;
const actionsIn = (html: string) =>
  [...html.matchAll(/data-action="([^"]+)"/g)].map(([, action]) => action);

/** The opening tag of the button with this action. */
const button = (html: string, action: string) =>
  html.match(/<button[^>]*>/g)?.find((tag) => tag.includes(`data-action="${action}"`)) ?? '';

const begin = (...actions: readonly TestAction[]): TestState =>
  [
    { type: 'prepare', provider: OPENAI } as const,
    {
      type: 'prepared',
      run: {
        id: openTestId(1),
        subjectId: subject.id,
        locale: 'pl',
        startedAt: 1,
        questions: [sampleQuestion()],
      },
    } as const,
    ...actions,
  ].reduce(updateTest, NO_TEST);

describe('the start', () => {
  it.each([
    ['pl', 'Pytania układa model AI', 'Wybierz model'],
    ['en', 'An AI model writes the questions', 'Choose a model'],
  ] as const)(
    'has only a message without a provider, and leads to the choice of one, in %s',
    (locale, who, what) => {
      const html = show({ locale });
      expect(html).toContain('data-open-test="setup"');
      expect(html).toMatch(new RegExp(`data-test-no-provider="true">[^<]*${who}[^<]*${what}`));
      expect(html).not.toContain('<select');
      expect(actionsIn(html)).toEqual(['open-provider']);
      expect(button(html, 'open-provider')).toContain('class="quiet"');
    },
  );

  it.each([
    ['pl', 'offline cloud model', { isOnline: false }],
    ['en', 'offline cloud model', { isOnline: false }],
    ...FAILURES.flatMap((failure) =>
      LOCALES.map((locale) => [locale, failure, { state: { status: 'idle', failure } }] as const),
    ),
  ] as const)('leaves no way to a test without AI in %s after: %s', (locale, _, shown) => {
    const html = show({ locale, provider: OPENAI, ...shown });
    expect(actionsIn(html)).toEqual(['test-scope', 'start-model-test', 'open-provider']);
    expect(html).not.toMatch(
      /bez AI|bez internetu|bez niego|na tym urządzeniu|z materiałów|without|on this device/i,
    );
  });

  it('says where the material goes before the button that sends it', () => {
    const cloud = show({ provider: OPENAI });
    expect(cloud).toMatch(/data-provider-place="cloud".*trafią do: OpenAI.*Nic nie wyślemy/s);
    expect(button(cloud, 'start-model-test')).toContain('aria-disabled="false"');
    const offline = show({ provider: OPENAI, isOnline: false });
    expect(offline).toContain('data-provider-place="offline"');
    expect(button(offline, 'start-model-test')).toContain('aria-disabled="true"');
    expect(offline).toContain('gdy wróci połączenie');
  });

  it.each([
    ['pl', 'cały materiał', 'najwyżej 100', 'kilku częściach'],
    ['en', 'all the material', 'at most 100', 'several parts'],
  ] as const)(
    'covers the whole scope and asks for no number in %s',
    (locale, whole, most, parts) => {
      const html = show({ locale, provider: OPENAI });
      expect(html.match(/<select/g)).toHaveLength(1);
      expect(html).not.toMatch(/test-count|Liczba pytań|Number of questions/i);
      expect(html).toContain(whole);
      expect(html).toMatch(/<select[^>]*aria-describedby="open-test-scope-hint"/);
      expect(html).toMatch(new RegExp(`id="open-test-scope-hint"[^>]*>[^<]*${most}`));
      expect(html).toMatch(new RegExp(`data-notice="cloud".*${parts}`, 's'));
    },
  );

  it('offers the topics with files and those of the knowledge base', () => {
    const topics = [sampleTopic(1), sampleTopic(2, { files: [], map: null })].map(listed);
    const html = show({ topics, provider: OPENAI });
    expect(html).toContain(`value="course:${topics[0]?.id}"`);
    expect(html).not.toContain(`value="course:${topics[1]?.id}"`);
    expect(html).toContain('value="kb:motion"');
  });

  it('leads to the topics when there is nothing to ask about, and still shows the history', () => {
    const empty = studySubject(newSubject('Nowy', { pl: 'Opis', en: 'Text' }, []));
    const html = show({ of: empty, tests: [sampleOpenTest()] });
    expect(button(html, 'go-topics')).toContain('class="primary"');
    expect(button(html, 'start-model-test')).toBe('');
    expect(html).toContain(`data-test-row="${openTestId(1)}"`);
  });

  it('says in place why a test did not start', () => {
    const html = show({ state: { status: 'idle', failure: 'timeout' }, provider: OPENAI });
    expect(html).toMatch(/data-test-failure="timeout"><div role="alert"/);
    expect(button(html, 'start-model-test')).not.toBe('');
  });
});

describe('the work on the questions', () => {
  const preparing = (finished: number, total: number) =>
    show({
      state: [
        { type: 'prepare', provider: OPENAI } as const,
        { type: 'progress', progress: { finished, total } } as const,
      ].reduce(updateTest, NO_TEST),
    });

  it('says which part of the material a model reads, also to a screen reader', () => {
    const html = preparing(1, 5);
    expect(html).toMatch(/role="status"[^>]*>Pytania układa OpenAI… Część 2 z 5\.</);
    expect(html).toContain('<strong>Pytania układa OpenAI… Część 2 z 5.</strong>');
    expect(button(html, 'cancel-test-request')).not.toBe('');
  });

  it('counts no parts when there is only one', () => {
    expect(preparing(0, 1)).toContain('<strong>Pytania układa OpenAI…</strong>');
  });
});

describe('a question', () => {
  it('can be checked with no answer, offline and without a provider, but not graded', () => {
    const alone = show({ state: begin() });
    expect(alone).toContain('data-test-position="1/1"');
    expect(button(alone, 'grade-with-model')).toBe('');
    expect(button(alone, 'compare-answer')).toContain('class="primary"');
    const blank = show({ state: begin(), provider: OPENAI });
    expect(button(blank, 'grade-with-model')).toContain('aria-disabled="true"');
    expect(blank).toContain('Napisz odpowiedź');
    const written = begin({ type: 'write', text: 'Droga.' });
    expect(button(show({ state: written, provider: OPENAI }), 'grade-with-model')).toContain(
      'aria-disabled="false"',
    );
    const offline = show({ state: written, provider: OPENAI, isOnline: false });
    expect(button(offline, 'grade-with-model')).toContain('aria-disabled="true"');
  });

  it('shows which terms were used, in words too, and asks for a verdict', () => {
    const html = show({ state: begin({ type: 'compare', text: 'Droga.' }) });
    expect(html).toMatch(/data-term-used="true".*droga.*użyto.*data-term-used="false".*nie użyto/s);
    expect(html.match(/data-self-verdict/g)).toHaveLength(3);
  });

  it('names the verdict, the score and the reasons after grading', () => {
    const html = show({
      state: begin(
        { type: 'write', text: 'Droga.' },
        { type: 'grade', provider: OPENAI },
        {
          type: 'graded',
          grade: { by: 'model', score: 72, right: ['Jest droga.'], missing: ['Brak czasu.'] },
        },
      ),
      provider: OPENAI,
    });
    expect(html).toMatch(/data-test-verdict="partial" data-test-score="72".*Częściowo.*72\/100/s);
    expect(html).toMatch(/Co było dobrze.*Jest droga\..*Czego zabrakło.*Brak czasu\./s);
    expect(button(html, 'finish-test')).not.toBe('');
    expect(button(html, 'next-question')).toBe('');
  });

  it('asks before the test is given up', () => {
    const html = show({ state: begin(), panel: { type: 'quit' } });
    expect(html).toMatch(/role="alertdialog"[^>]*data-topic-panel="quit-test"/);
    expect(button(html, 'quit-test')).toBe('');
  });
});

it('shows a saved test with every answer in the language of the test', () => {
  const html = show({
    tests: [sampleOpenTest()],
    panel: { type: 'test', id: openTestId(1) },
    locale: 'en',
  });
  expect(html).toContain('data-open-test="review"');
  expect(html.match(/data-test-verdict="/g)).toHaveLength(3);
  expect(html.match(/data-test-score="/g)).toHaveLength(1);
  expect(html).toMatch(/<h3 class="open-test-ask" lang="pl">/);
  expect(html).toContain('No answer.');
  expect(button(html, 'close-test')).not.toBe('');
});
