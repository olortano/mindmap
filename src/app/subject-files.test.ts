import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ListedTopic, TopicFile } from '../domain/course/topic';
import type { Locale } from '../i18n/translate';
import { listed, sampleTopic, sampleTopicFile } from '../testing/sample-topics';
import { CourseShell } from './CourseShell';
import { SubjectFiles } from './SubjectFiles';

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

const show = (shown: readonly ListedTopic[], locale: Locale = 'pl') =>
  renderToStaticMarkup(createElement(SubjectFiles, { locale, topics: shown }));

const textsIn = (html: string) =>
  [...html.matchAll(/>([^<]+)</g)].map(([, text]) => text?.trim() ?? '').filter(Boolean);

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
