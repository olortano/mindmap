import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ListedTopic, TopicFile } from '../domain/course/topic';
import type { Locale } from '../i18n/translate';
import { listed, sampleTopic, sampleTopicFile } from '../testing/sample-topics';
import { CourseShell } from './CourseShell';
import { SubjectFiles, SubjectFilesCard } from './SubjectFiles';
import { TopicsScreen } from './TopicsScreen';
import { NO_TOPIC_WORK } from './topic-work';

const file = (name: string, format: TopicFile['format']): TopicFile => ({
  ...sampleTopicFile(name),
  format,
});
const topics = [
  sampleTopic(1, {
    label: 'Wykład 1',
    title: 'Popyt',
    files: [file('slajdy.pptx', 'pptx'), file('skrypt.pdf', 'pdf')],
  }),
  sampleTopic(2, { label: 'Wykład 2', title: 'Podaż', files: [] }),
  sampleTopic(3, {
    label: '',
    title: 'Powtórka',
    files: [file('notatki.md', 'markdown'), file('skrypt.pdf', 'pdf'), file('plan.txt', 'text')],
  }),
].map(listed);

const ignore = () => undefined;

const showFolded = (shown: readonly ListedTopic[], locale: Locale = 'pl') =>
  renderToStaticMarkup(createElement(SubjectFiles, { locale, topics: shown }));
const show = (shown: readonly ListedTopic[], locale: Locale = 'pl') =>
  renderToStaticMarkup(
    createElement(SubjectFilesCard, { locale, topics: shown, isOpen: true, onToggle: ignore }),
  );

const textsIn = (html: string) =>
  [...html.matchAll(/>([^<]+)</g)].map(([, text]) => text?.trim() ?? '').filter(Boolean);

/** Whether the toggle is unfolded, and the tag of the element that it names. */
function toggleOf(html: string) {
  const [toggle = 'none'] =
    /<h2[^>]*><button[^>]*data-action="toggle-files"[^>]*>/.exec(html) ?? [];
  const [, id = 'none'] = /aria-controls="([^"]+)"/.exec(toggle) ?? [];
  return {
    isExpanded: /aria-expanded="([^"]+)"/.exec(toggle)?.[1],
    content: new RegExp(`<div id="${id}"[^>]*>`).exec(html)?.[0] ?? 'none',
  };
}

it.each([
  ['files', topics, 5],
  ['no files', [], 0],
])('starts folded, with only the number in sight, for a subject with %s', (_name, shown, count) => {
  const html = showFolded(shown);
  expect(textsIn(html)).toEqual([`Wszystkie pliki: ${count}`]);
  expect(html).toContain(`data-subject-files="${count}"`);
  expect(toggleOf(html).isExpanded).toBe('false');
  expect(toggleOf(html).content).toContain('hidden=""');
});

it('shows another arrow once it is unfolded', () => {
  const arrowIn = (html: string) => /<path d="([^"]+)"/.exec(html)?.[1];
  const open = show(topics);
  expect(toggleOf(open).isExpanded).toBe('true');
  expect(toggleOf(open).content).toMatch(/^<div id="[^"]+">$/);
  expect(arrowIn(open)).toBeDefined();
  expect(arrowIn(open)).not.toBe(arrowIn(showFolded(topics)));
});

it('comes last among the topics, below the list and the open topic', () => {
  const html = renderToStaticMarkup(
    createElement(TopicsScreen, {
      locale: 'pl',
      topics,
      openId: topics[0]?.id ?? null,
      panel: null,
      controls: {
        work: NO_TOPIC_WORK,
        provider: null,
        isOnline: false,
        createSubject: ignore,
        openPanel: ignore,
        saveTopic: ignore,
        moveTopic: ignore,
        deleteTopic: ignore,
        chooseFile: ignore,
        receiveDrop: ignore,
        removeFile: ignore,
        makeMap: ignore,
        cancelMap: ignore,
      },
      now: 0,
      onOpen: ignore,
      onOpenMap: ignore,
      onOpenProvider: ignore,
      onClosePanel: ignore,
      onEscape: ignore,
    }),
  );
  const places = ['class="topic-rows"', 'data-open-topic=', 'data-subject-files='].map((mark) =>
    html.indexOf(mark),
  );
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(html).toMatch(/<\/section><\/div>$/);
  expect(html.split('data-subject-files=')[1]).not.toContain('data-open-topic');
});

it('lists every file of the subject with its type and its topic', () => {
  expect(textsIn(show(topics))).toEqual([
    'Wszystkie pliki: 5',
    ...['.pptx', 'slajdy.pptx', 'Wykład 1 · Popyt'],
    ...['.pdf', 'skrypt.pdf', 'Wykład 1 · Popyt'],
    ...['.md', 'notatki.md', 'Powtórka'],
    ...['.pdf', 'skrypt.pdf', 'Powtórka'],
    ...['.txt', 'plan.txt', 'Powtórka'],
  ]);
  expect(textsIn(show(topics, 'en'))[0]).toBe('All files: 5');
});

it.each([
  ['topics without files', topics.slice(1, 2)],
  ['no topics', []],
])('says calmly that there are no files yet, with %s', (_name, shown) => {
  const html = show(shown);
  expect(textsIn(html)).toEqual([
    'Wszystkie pliki: 0',
    'Ten przedmiot nie ma jeszcze plików. Pierwszy dodasz w wybranym temacie.',
  ]);
  expect(html).not.toContain('<ul');
  expect(textsIn(show(shown, 'en'))).toEqual([
    'All files: 0',
    'This subject has no files yet. Add the first one in any topic.',
  ]);
});

it('counts the files on the tab of the topics, from every tab of the subject', () => {
  const tabs = (fileCount: number) =>
    renderToStaticMarkup(
      createElement(CourseShell, {
        locale: 'pl',
        title: 'Ekonomia',
        subject: null,
        titleRef: null,
        mastery: 0,
        tab: 'map',
        fileCount,
        isFull: false,
        onBack: () => undefined,
        onClose: () => undefined,
        onTab: () => undefined,
        children: null,
      }),
    );
  expect(tabs(5)).toMatch(/data-course-tab="topics"[^>]*>Tematy <span[^>]*>Pliki: 5<\/span>/);
  expect(tabs(0)).toMatch(/data-course-tab="topics"[^>]*>Tematy <\/button>/);
});
