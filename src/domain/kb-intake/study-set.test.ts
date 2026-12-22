import { describe, expect, it } from 'vitest';
import {
  appealReply,
  elasticityExercise,
  elasticityReply,
  sampleStudySet,
} from '../../testing/sample-study-set';
import { decode } from '../decoding/decoder';
import { checkKbFiles } from '../kb-contrib/gates';
import type { Subject } from '../knowledge/subject';
import { buildStudySet, type FinishedChunk } from './build-study-set';
import { checkStudySet, studySetContribution } from './check-study-set';
import { studySet } from './decode-study-set';
import { copiedPassages } from './own-words';
import type { ChunkContent } from './reply';
import type { StudySetContent } from './study-set';

const chunk = (content: ChunkContent, firstPage = 1, lastPage = firstPage): FinishedChunk => ({
  chunk: { text: 'material', firstPage, lastPage },
  content,
  copied: [],
});
const build = (first: ChunkContent, ...later: readonly ChunkContent[]) =>
  buildStudySet([chunk(first), ...later.map((content, index) => chunk(content, index + 2))], []);
const appeal = build(appealReply);
const elasticity = build(elasticityReply);

const note = (parts: string) =>
  `Written from scratch for this knowledge base, based on course material, part ${parts}.`;
const PASSED = [1, 2, 3, 4].map((gate) => ({ gate, status: 'passed' }));

describe('a study set from chunks', () => {
  it('has a map with one root, topics, a glossary and flashcards with a source', () => {
    const { subject, flashcards } = buildStudySet([chunk(appealReply, 3, 7)], []);
    const sourceRef = { type: 'own-words', note: note('3-7') };
    const [first, deadline] = appealReply.topics;
    expect(subject).toEqual({
      id: 'administrative-procedure',
      ...appealReply.subject,
      mindMap: {
        nodes: [
          { id: 'root', label: appealReply.subject.title, parentId: null },
          { id: 'appeal', label: first?.title, parentId: 'root', topicId: 'appeal' },
          {
            id: 'appeal-deadline',
            label: deadline?.title,
            parentId: 'appeal',
            topicId: 'appeal-deadline',
          },
        ],
      },
      topics: [
        {
          id: 'appeal',
          title: first?.title,
          summary: first?.summary,
          body: first?.body,
          glossaryIds: ['final-decision'],
          sourceRef,
        },
        {
          id: 'appeal-deadline',
          title: deadline?.title,
          summary: deadline?.summary,
          body: deadline?.body,
          glossaryIds: [],
          sourceRef,
        },
      ],
      glossary: [
        {
          id: 'final-decision',
          term: appealReply.terms[0]?.term,
          definition: appealReply.terms[0]?.definition,
          sourceRef,
        },
      ],
      exercises: [],
    });
    expect(flashcards).toEqual(
      appealReply.flashcards.map((card) => ({
        ...card,
        id: expect.stringMatching(/^[0-9a-f]{16}$/),
        sourceRef,
      })),
    );
  });

  it('adds later chunks to what is there', () => {
    const [topic] = appealReply.topics;
    const [card] = appealReply.flashcards;
    const [term] = appealReply.terms;
    if (!topic || !card || !term) throw new Error('expected a full sample');
    const more = { pl: 'Organ może też uchylić decyzję.', en: 'It can also annul the decision.' };
    const { subject, flashcards } = build(
      appealReply,
      {
        ...appealReply,
        topics: [{ ...topic, parentId: 'nowhere', body: more }],
        flashcards: [{ ...card, topicId: 'appeal', answer: more }],
        terms: [{ ...term, topicId: 'appeal-deadline', definition: more }],
      },
      { ...elasticityReply, exercises: [elasticityExercise, elasticityExercise] },
    );
    expect(subject.mindMap.nodes.map(({ id, parentId }) => [id, parentId])).toEqual([
      ['root', null],
      ['appeal', 'root'],
      ['appeal-deadline', 'appeal'],
      ['elasticity', 'root'],
    ]);
    expect(subject.topics[0]?.body).toEqual({
      pl: `${topic.body.pl}\n\n${more.pl}`,
      en: `${topic.body.en}\n\n${more.en}`,
    });
    expect(subject.topics[0]?.sourceRef.note).toBe(note('1, 2'));
    expect(subject.topics[1]?.glossaryIds).toEqual(['final-decision']);
    expect(subject.glossary.map(({ definition }) => definition)).toEqual([
      term.definition,
      elasticityReply.terms[0]?.definition,
    ]);
    expect(subject.exercises.map(({ id }) => id)).toEqual([
      'price-elasticity',
      'price-elasticity-2',
    ]);
    expect(flashcards).toHaveLength(3);
    expect(flashcards[0]?.answer).toEqual(card.answer);
    expect(checkStudySet({ subject, flashcards }).findings).toEqual([]);
  });

  it('is the same every time', () => {
    expect(JSON.stringify(build(appealReply, elasticityReply))).toBe(
      JSON.stringify(build(appealReply, elasticityReply)),
    );
  });

  it('gives a question the same id wherever it comes from, and another question another one', () => {
    const alone = build({ ...appealReply, flashcards: appealReply.flashcards.slice(1) });
    expect(alone.flashcards[0]?.id).toBe(appeal.flashcards[1]?.id);
    expect(new Set(appeal.flashcards.map(({ id }) => id)).size).toBe(2);
  });

  it('never takes the id of another subject, because progress is kept by that id', () => {
    const idWith = (...taken: readonly string[]) =>
      buildStudySet([chunk(appealReply)], taken).subject.id;
    expect(idWith('administrative-procedure')).toBe('administrative-procedure-2');
    expect(idWith('administrative-procedure', 'administrative-procedure-2')).toBe(
      'administrative-procedure-3',
    );
  });

  it('has an id even when the title has no Latin letter', () => {
    const title = { pl: 'Право', en: 'Право' };
    const subject = { ...appealReply.subject, title };
    expect(build({ ...appealReply, subject }).subject.id).toBe('subject');
  });

  it('keeps its root apart from a topic called root', () => {
    const [topic] = elasticityReply.topics;
    if (!topic) throw new Error('expected a topic');
    const set = build({
      ...elasticityReply,
      topics: [topic, { ...topic, id: 'root', parentId: 'elasticity' }],
    });
    expect(set.subject.mindMap.nodes.map(({ id }) => id)).toEqual(['root-2', 'elasticity', 'root']);
    expect(checkStudySet(set).findings).toEqual([]);
  });
});

describe('the gates', () => {
  it('need no formula check for a descriptive subject', () => {
    expect(checkStudySet(appeal)).toEqual({
      findings: [],
      gates: [
        { gate: 1, status: 'passed' },
        { gate: 2, status: 'not-required' },
        { gate: 3, status: 'passed' },
        { gate: 4, status: 'passed' },
      ],
    });
  });

  it('try the formulas of a subject with exercises', () => {
    expect(checkStudySet(elasticity)).toEqual({ findings: [], gates: PASSED });
    expect(checkStudySet(sampleStudySet())).toEqual({ findings: [], gates: PASSED });
  });

  const withCard = (change: object): StudySetContent => ({
    ...elasticity,
    flashcards: elasticity.flashcards.map((card) => ({ ...card, ...change })),
  });
  const withSubject = (change: (subject: Subject) => Partial<Subject>): StudySetContent => ({
    ...elasticity,
    subject: { ...elasticity.subject, ...change(elasticity.subject) },
  });
  const withTopic = (change: object) =>
    withSubject(({ topics }) => ({ topics: topics.map((topic) => ({ ...topic, ...change })) }));
  const withFormula = (formula: string) =>
    withSubject(({ exercises }) => ({
      exercises: exercises.map((exercise) => ({
        ...exercise,
        answer: { ...exercise.answer, formula },
      })),
    }));
  const text = (pl: string) => ({ pl, en: 'Text.' });
  const badNotes = [
    'slajd 3',
    'Slides 1-2',
    'a slide',
    'wyklad.pptx',
    'PowerPoint',
    'TODO',
    'tbd',
    'FIXME',
  ];

  it.each<[string, number, string, string, StudySetContent]>([
    ...badNotes.flatMap((bad): [string, number, string, string, StudySetContent][] => {
      const change = { sourceRef: { type: 'own-words', note: bad } };
      return [
        [`the note "${bad}" on a topic`, 1, 'bad-source', 'sourceRef.note', withTopic(change)],
        [`the note "${bad}" on a flashcard`, 1, 'bad-source', 'sourceRef.note', withCard(change)],
      ];
    }),
    ['a flashcard without a topic', 1, 'unknown-reference', 'topicId', withCard({ topicId: 'x' })],
    ['a flashcard with a bad id', 1, 'bad-id', 'id', withCard({ id: 'A 1' })],
    ['a flashcard without an answer', 1, 'blank', 'answer.pl', withCard({ answer: text(' ') })],
    ['a flashcard with a hidden field', 1, 'unknown-field', '', withCard({ file: 'JVBERi0' })],
    [
      'the same flashcard twice',
      1,
      'duplicate',
      'id',
      { ...elasticity, flashcards: [...elasticity.flashcards, ...elasticity.flashcards] },
    ],
    [
      'a formula that divides by zero',
      2,
      'division-by-zero',
      'answer.formula',
      withFormula('dq / (dp - 5)'),
    ],
    ['a formula with code', 2, 'unknown-function', 'answer.formula', withFormula('alert(dq) + dp')],
    [
      'a lecturer in a topic',
      3,
      'lecturer',
      'body.pl',
      withTopic({ body: text('Mówi dr Jan Testowy.') }),
    ],
    [
      'a lecturer in a flashcard',
      3,
      'lecturer',
      'question.pl',
      withCard({ question: text('Co mówi dr Jan Testowy?') }),
    ],
    [
      'an address in a flashcard',
      3,
      'email',
      'answer.pl',
      withCard({ answer: text('jan.testowy@example.com') }),
    ],
    [
      'a key in a flashcard',
      3,
      'secret',
      'answer.pl',
      withCard({ answer: text('sk-proj-T3stOnly0Pa1b2c3d4') }),
    ],
    [
      'a file in a topic',
      4,
      'embedded-file',
      'body.pl',
      withTopic({ body: text('data:image/png;base64,iVBO') }),
    ],
    [
      'a file in a flashcard',
      4,
      'embedded-file',
      'answer.pl',
      withCard({ answer: text('data:application/pdf;base64,JVBERi0') }),
    ],
  ])('refuse %s', (_name, gate, code, path, set) => {
    const { findings, gates } = checkStudySet(set);
    expect(findings).toEqual([expect.objectContaining({ gate, code, path })]);
    expect(gates).toEqual(
      PASSED.map((result) => (result.gate === gate ? { gate, status: 'failed' } : result)),
    );
    expect(JSON.stringify(findings)).not.toMatch(/testowy|example\.com|T3stOnly/i);
  });

  it('have no limit on the number of flashcards', () => {
    const [card] = elasticity.flashcards;
    if (!card) throw new Error('expected a flashcard');
    const flashcards = Array.from({ length: 2000 }, (_, index) => ({ ...card, id: `c${index}` }));
    expect(checkStudySet({ ...elasticity, flashcards }).findings).toEqual([]);
  });
});

describe('the files for mindmap-kb', () => {
  const filesOf = (set: StudySetContent) => {
    const contribution = studySetContribution(set);
    if (!contribution.ok) throw new Error(JSON.stringify(contribution.findings));
    return contribution.files;
  };

  it('are those of schemaVersion 1 and hold no flashcards', () => {
    const files = filesOf(elasticity);
    expect(checkKbFiles(files)).toEqual([]);
    expect(files.map(({ path }) => path)).toEqual([
      'subjects/elasticity-of-demand/subject.json',
      'subjects/elasticity-of-demand/glossary.json',
      'subjects/elasticity-of-demand/topics/elasticity.json',
      'subjects/elasticity-of-demand/exercises/price-elasticity.json',
    ]);
    expect(files.map(({ text }) => JSON.parse(text))).toEqual([
      {
        schemaVersion: 1,
        id: 'elasticity-of-demand',
        ...elasticityReply.subject,
        mindMap: elasticity.subject.mindMap,
      },
      { schemaVersion: 1, terms: elasticity.subject.glossary },
      { schemaVersion: 1, ...elasticity.subject.topics[0] },
      { schemaVersion: 1, ...elasticity.subject.exercises[0] },
    ]);
    const published = files.map(({ text }) => text).join();
    for (const { id, question, answer } of elasticity.flashcards) {
      for (const secret of [id, question.pl, question.en, answer.pl, answer.en]) {
        expect(published).not.toContain(secret);
      }
    }
  });

  it('have no exercises for a descriptive subject', () => {
    expect(filesOf(appeal).filter(({ path }) => path.includes('exercises'))).toEqual([]);
  });

  it('are refused when a gate finds something', () => {
    const [topic] = appeal.subject.topics;
    if (!topic) throw new Error('expected a topic');
    const summary = { pl: 'Mówi dr Jan Testowy.', en: 'Text.' };
    const subject = {
      ...appeal.subject,
      topics: [{ ...topic, summary }, ...appeal.subject.topics.slice(1)],
    };
    expect(studySetContribution({ ...appeal, subject })).toEqual({
      ok: false,
      findings: [expect.objectContaining({ gate: 3, code: 'lecturer' })],
    });
  });
});

describe('own words', () => {
  const words = (count: number, from = 0) =>
    Array.from({ length: count }, (_, index) => `słowo${from + index}`).join(' ');

  it('are 14 words in a row at most, whatever the case and punctuation', () => {
    const source = `Wstęp. ${words(40)}`;
    const texts = [
      { path: 'short', text: `A ${words(14, 3)} b` },
      { path: 'long', text: `A ${words(15, 3).toUpperCase().replaceAll(' ', ',\n')} b` },
      { path: 'twice', text: `${words(16)} przerwa ${words(20, 20)}` },
    ];
    expect(copiedPassages([source], texts)).toEqual([
      { path: 'long', text: words(15, 3) },
      { path: 'twice', text: words(16) },
      { path: 'twice', text: words(20, 20) },
    ]);
  });

  it('are compared with every source, but not across two of them', () => {
    const texts = [{ path: 'both', text: `${words(15, 100)} ${words(15)} ${words(14, 200)}` }];
    expect(copiedPassages([words(15), words(15, 100), words(14, 200)], texts)).toEqual([
      { path: 'both', text: words(15, 100) },
      { path: 'both', text: words(15) },
    ]);
  });
});

describe('a saved study set', () => {
  const problemsOf = (value: unknown) => {
    const result = decode(studySet, value);
    return result.ok ? [] : result.problems.map(({ path, code }) => `${path} ${code}`);
  };
  const sample = sampleStudySet();
  const { subject, flashcards } = sample;

  it('is read back as it is', () => {
    expect(decode(studySet, sample)).toEqual({ ok: true, value: sample });
  });

  it.each<[string, object, string[]]>([
    ['an unknown field', { ...sample, file: 'JVBERi0' }, ['file unknown-field']],
    ['a wrong time', { ...sample, appliedAt: 1e16 }, ['appliedAt out-of-range']],
    [
      'an exercise about nothing',
      {
        ...sample,
        subject: { ...subject, exercises: [{ ...subject.exercises[0], topicId: 'x' }] },
      },
      ['subject.exercises[0].topicId out-of-range'],
    ],
    [
      'an exercise twice',
      {
        ...sample,
        subject: { ...subject, exercises: [...subject.exercises, ...subject.exercises] },
      },
      ['subject.exercises[1].id duplicate'],
    ],
    [
      'a topic with an unknown term',
      { ...sample, subject: { ...subject, glossary: [] } },
      ['subject.topics[0].glossaryIds[0] out-of-range'],
    ],
    [
      'a flashcard about nothing',
      { ...sample, flashcards: [{ ...flashcards[0], topicId: 'x' }] },
      ['flashcards[0].topicId out-of-range'],
    ],
    [
      'a flashcard twice',
      { ...sample, flashcards: [flashcards[0], flashcards[0]] },
      ['flashcards[1].id duplicate'],
    ],
    [
      'an API key as an id',
      { ...sample, subject: { ...subject, id: `sk-${'ab1'.repeat(10)}` } },
      ['subject.id bad-format'],
    ],
  ])('with %s is refused', (_name, value, problems) => {
    expect(problemsOf(value)).toEqual(problems);
  });
});
