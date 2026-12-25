import { describe, expect, it } from 'vitest';
import { sampleAnswer, sampleOpenTest, sampleQuestion } from '../../testing/sample-open-tests';
import { sampleStudySet, studySubject } from '../../testing/sample-study-set';
import { sampleSubject } from '../../testing/sample-subject';
import { sampleTopic } from '../../testing/sample-topics';
import { buildDeviceMap } from '../course/device-map';
import type { TopicFile } from '../course/topic';
import type { StudySubject } from '../kb-intake/study-set';
import type { OpenTest } from './open-test';
import { leastAsked, type Passage, passagesOf } from './passages';
import { referenceOf } from './reference';

const subject = studySubject();

/** Topics `A`, `B`… and terms, each with its own text. */
function subjectOf(
  titles: readonly string[],
  terms: readonly string[] = [],
  cards: readonly [topic: string, question: string][] = [],
): StudySubject {
  const [topic] = subject.topics;
  const [term] = subject.glossary;
  const [card] = sampleStudySet().flashcards;
  if (!topic || !term || !card) throw new Error('expected one of each');
  const both = (text: string) => ({ pl: text, en: text });
  return {
    ...subject,
    topics: titles.map((title) => ({
      ...topic,
      id: title.toLowerCase(),
      title: both(title),
      body: both(`To jest tekst ${title}.`),
      glossaryIds: [],
    })),
    glossary: terms.map((name) => ({ ...term, id: name, term: both(name) })),
    flashcards: cards.map(([title, question]) => ({
      ...card,
      id: question,
      topicId: title.toLowerCase(),
      question: both(question),
      answer: both(`Odpowiedź na ${question}`),
    })),
  };
}

const testAbout = (passages: readonly Passage[]): OpenTest =>
  sampleOpenTest(1, {
    answers: passages.map(({ about, text, question }) =>
      sampleAnswer({
        question: sampleQuestion({
          about,
          text: question ?? `Co mówi ${about}?`,
          reference: referenceOf(text),
        }),
      }),
    ),
  });
const abouts = (passages: readonly Passage[]) => passages.map(({ about }) => about);

describe('passagesOf', () => {
  it('reads topics, terms and flashcards in the language of the test', () => {
    const { subject: content, flashcards } = sampleStudySet();
    const [card, , ...others] = flashcards;
    if (card === undefined) throw new Error('expected a flashcard');
    expect(passagesOf([{ ...content, flashcards: [card, ...others] }], 'en')).toEqual([
      {
        about: 'Motion',
        kind: 'topic',
        text: "It is 'speed' \\ ½ x²",
        terms: [],
        question: 'What is speed?',
      },
      { about: 'speed', kind: 'term', text: 'Distance over time.', terms: [], question: null },
      {
        about: 'Motion',
        within: 'Physics',
        kind: 'topic',
        text: 'First paragraph.\n\nSecond paragraph.',
        terms: ['speed'],
        question: null,
      },
    ]);
    expect(abouts(passagesOf([subject], 'pl'))).toEqual(['Motion (pl)', 'speed (pl)']);
  });

  it('reads the map that the device makes from files', () => {
    const file: TopicFile = {
      name: 'wykład.md',
      format: 'markdown',
      pages: [
        {
          number: 1,
          text: '# Popyt\n\nPopyt maleje, gdy cena rośnie.\n\n# Podaż\n\nPodaż rośnie razem z ceną.',
        },
      ],
      addedAt: 1,
    };
    const map = buildDeviceMap(sampleTopic(), [file], 5);
    if (map === null) throw new Error('expected a map');
    const passages = passagesOf([studySubject(map.subject, map.flashcards)], 'pl');
    expect(passages.map(({ about, text }) => [about, text])).toEqual([
      ['Popyt', 'Popyt maleje, gdy cena rośnie.'],
      ['Podaż', 'Podaż rośnie razem z ceną.'],
    ]);
  });

  it('covers different sources, kinds and places before it comes back to one', () => {
    const first = subjectOf(
      ['A', 'B'],
      ['t', 'u'],
      [
        ['A', 'a1'],
        ['A', 'a2'],
        ['B', 'b1'],
      ],
    );
    const second = subjectOf(['C']);
    const passages = passagesOf([first, second], 'pl');
    expect(abouts(passages)).toEqual(['A', 'C', 't', 'B', 'u', 'A', 'B', 'A']);
    expect(passagesOf([first, second], 'pl')).toEqual(passages);
  });

  it('holds an exact copy once, and everything that differs', () => {
    const twice = subjectOf(['A'], ['t'], [['A', 'a1']]);
    const other = subjectOf(['A'], [], [['A', 'a2']]);
    const passages = passagesOf([twice, twice, other], 'pl');
    expect(passages.map(({ about, question }) => [about, question])).toEqual([
      ['A', 'a1'],
      ['t', null],
      ['A', 'a2'],
      ['A', null],
    ]);
  });

  it('skips what holds nothing to ask about', () => {
    const blank = subjectOf(['A', '…'], ['—']);
    const [topic] = blank.topics;
    if (topic === undefined) throw new Error('expected a topic');
    const dots = { ...topic, id: 'b', title: { pl: 'B', en: 'B' }, body: { pl: '[…]', en: ' ' } };
    expect(abouts(passagesOf([{ ...blank, topics: [...blank.topics, dots] }], 'pl'))).toEqual([
      'A',
    ]);
    expect(passagesOf([], 'pl')).toEqual([]);
    expect(
      passagesOf([{ ...studySubject(sampleSubject()), topics: [], glossary: [] }], 'pl'),
    ).toEqual([]);
  });

  it('leaves out a topic with only a few words, as the title slide of a lecture', () => {
    const { topics, ...rest } = subjectOf(['Tytuł', 'Treść']);
    const [first, second] = topics;
    if (!first || !second) throw new Error('expected two topics');
    const slide = { ...first, body: { pl: 'Wykład 3, 12.03', en: 'Lecture 3, 12.03' } };
    expect(abouts(passagesOf([{ ...rest, topics: [slide, second] }], 'pl'))).toEqual(['Treść']);
  });
});

describe('leastAsked', () => {
  const passages = passagesOf([subjectOf(['A', 'B', 'C', 'D'])], 'pl');

  it('keeps the order when nothing was asked', () => {
    expect(leastAsked(passages, [])).toEqual(passages);
    expect(leastAsked(passages, [sampleOpenTest()])).toEqual(passages);
  });

  it('puts what was asked more often later, over all tests', () => {
    const [a, b] = passages;
    if (!a || !b) throw new Error('expected passages');
    expect(abouts(leastAsked(passages, [testAbout([a, b]), testAbout([a])]))).toEqual([
      'C',
      'D',
      'B',
      'A',
    ]);
  });

  const cards: [string, string][] = [
    ['A', 'a0'],
    ['A', 'a1'],
    ['A', 'a2'],
  ];

  it('puts what was never asked first, also in a place that was asked about a lot', () => {
    const all = passagesOf([subjectOf(['A', 'B'], [], cards)], 'pl');
    expect(abouts(all)).toEqual(['A', 'B', 'A', 'A', 'A']);
    const next = leastAsked(all, [testAbout(all.slice(0, 3))]);
    expect(next).toEqual([all[3], all[4], all[1], all[0], all[2]]);
  });

  it('takes the questions of a model about one place for its passages in their order', () => {
    const all = passagesOf([subjectOf(['A'], ['t'], cards)], 'pl');
    const place = all.filter(({ about }) => about === 'A');
    const byModel = (text: string) =>
      sampleAnswer({ question: sampleQuestion({ about: 'A', text, reference: `Wzór: ${text}` }) });
    const first = sampleOpenTest(1, { answers: [byModel('Jeden?'), byModel('Dwa?')] });
    expect(leastAsked(place, [first])).toEqual([place[2], place[3], place[0], place[1]]);
    const second = sampleOpenTest(2, { answers: [byModel('Trzy?')] });
    expect(leastAsked(place, [second, first])[0]).toEqual(place[3]);
  });

  it('knows a passage by the sentence that a question quotes from it, also a cut one', () => {
    const [first] = passages;
    if (first === undefined) throw new Error('expected a passage');
    const place = ['Jeden. Dwa.', 'Trzy. Cztery.', 'Pięć. Sześć.'].map((text) => ({
      ...first,
      text,
    }));
    const quoting = (reference: string) =>
      sampleAnswer({ question: sampleQuestion({ about: 'A', reference }) });
    const test = sampleOpenTest(1, { answers: [quoting('Trzy.'), quoting('Sze…')] });
    expect(leastAsked(place, [test])).toEqual([place[0], place[1], place[2]]);
    const next = sampleOpenTest(2, { answers: [quoting('Dwa.')] });
    expect(leastAsked(place, [sampleOpenTest(1, { answers: [quoting('Trzy.')] }), next])).toEqual([
      place[2],
      place[0],
      place[1],
    ]);
  });

  it('knows a passage by the words that a question of a model shares with it', () => {
    const [first] = passages;
    if (first === undefined) throw new Error('expected a passage');
    const place = ['Popyt maleje, gdy cena rośnie.', 'Podaż rośnie, gdy koszty spadają.'].map(
      (text) => ({ ...first, text }),
    );
    const question = sampleQuestion({
      about: 'A',
      text: 'Kiedy rośnie podaż?',
      reference: 'Przy spadku kosztów.',
    });
    const test = sampleOpenTest(1, { answers: [sampleAnswer({ question })] });
    expect(leastAsked(place, [test])).toEqual(place);
  });

  it('counts a question of a model by what it is about', () => {
    const question = sampleQuestion({ about: 'A', reference: 'Inne słowa.' });
    const test = sampleOpenTest(1, { answers: [sampleAnswer({ question })] });
    expect(abouts(leastAsked(passages, [test]))).toEqual(['B', 'C', 'D', 'A']);
  });

  it('reaches every passage in a row of short tests', () => {
    const many = passagesOf(
      [
        subjectOf(
          ['A', 'B'],
          ['t'],
          [
            ['A', 'a1'],
            ['A', 'a2'],
            ['A', 'a3'],
            ['B', 'b1'],
          ],
        ),
      ],
      'pl',
    );
    const tests: OpenTest[] = [];
    for (let round = 0; round < 8; round += 1) {
      tests.push(testAbout(leastAsked(many, tests).slice(0, 2)));
    }
    const used = tests.flatMap(({ answers }) => answers.map(({ question }) => question.reference));
    expect(new Set(used)).toEqual(new Set(many.map(({ text }) => referenceOf(text))));
  });
});
