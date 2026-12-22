import { describe, expect, it } from 'vitest';
import { draftOf } from '../../testing/sample-intake-draft';
import { appealReply, elasticityExercise, elasticityReply } from '../../testing/sample-study-set';
import { decode } from '../decoding/decoder';
import {
  addExercise,
  changeExercise,
  changeFlashcard,
  changeParameter,
  changeSubject,
  changeTerm,
  changeTopic,
} from './edit-intake';
import { type IntakeDraft, intakeDraft, newDraft, type UnfinishedSet } from './intake-draft';
import { type IntakeReview, reviewIntake, runnableExercise } from './review-intake';

const appeal = draftOf(appealReply);
const elasticity = draftOf(elasticityReply);
const cardId = appeal.content.flashcards[0]?.id ?? '';
const EXERCISE = 'price-elasticity';

const changed = (draft: IntakeDraft, content: UnfinishedSet): IntakeDraft => ({
  ...draft,
  content,
});
const statuses = ({ gates }: IntakeReview) => gates.map(({ status }) => status);
const problems = ({ gates }: IntakeReview) => gates.flatMap((gate) => gate.problems);
const english = (en: string) => ({ pl: 'Tekst.', en });

describe('the review of a draft', () => {
  it('waits without a draft', () => {
    expect(reviewIntake(null)).toEqual({
      gates: [1, 2, 3, 4].map((gate) => ({ gate, status: 'pending', problems: [] })),
      ready: null,
    });
  });

  it('needs no formula for a descriptive set', () => {
    const review = reviewIntake(appeal);
    expect(statuses(review)).toEqual(['passed', 'not-required', 'passed', 'passed']);
    expect(review.ready).toEqual(appeal.content);
  });

  it('tries the formulas of a set with exercises', () => {
    const review = reviewIntake(elasticity);
    expect(statuses(review)).toEqual(['passed', 'passed', 'passed', 'passed']);
    expect(review.ready).toEqual(elasticity.content);
  });

  it.each([
    [
      'a blank title of a topic, once and not also for the map',
      changeTopic(appeal.content, 'appeal', { title: english(' ') }),
      { code: 'blank', place: { tab: 'map', itemId: 'appeal', field: 'title.en' } },
    ],
    [
      'a blank title of the subject',
      changeSubject(appeal.content, { title: english('') }),
      { code: 'blank', place: { tab: 'subject', itemId: null, field: 'title.en' } },
    ],
    [
      'a blank answer',
      changeFlashcard(appeal.content, cardId, { answer: english('') }),
      { code: 'blank', place: { tab: 'flashcards', itemId: cardId, field: 'answer.en' } },
    ],
    [
      'a blank definition',
      changeTerm(appeal.content, 'final-decision', { definition: english('') }),
      {
        code: 'blank',
        place: { tab: 'glossary', itemId: 'final-decision', field: 'definition.en' },
      },
    ],
    [
      'a blank source',
      changeTopic(appeal.content, 'appeal', { sourceRef: { type: 'own-words', note: '' } }),
      { code: 'blank', place: { tab: 'map', itemId: 'appeal', field: 'sourceRef.note' } },
    ],
  ])('names %s as missing, not as wrong', (_name, content, problem) => {
    const review = reviewIntake(changed(appeal, content));
    expect(statuses(review)).toEqual(['incomplete', 'not-required', 'passed', 'passed']);
    expect(problems(review)).toEqual([{ gate: 1, detail: null, ...problem }]);
    expect(review.ready).toBeNull();
  });

  it('keeps the formulas waiting while a number is missing', () => {
    const content = changeParameter(elasticity.content, EXERCISE, 1, { min: null });
    const review = reviewIntake(changed(elasticity, content));
    expect(statuses(review)).toEqual(['incomplete', 'pending', 'passed', 'passed']);
    expect(problems(review)).toEqual([
      {
        gate: 1,
        code: 'missing',
        detail: null,
        place: { tab: 'exercises', itemId: EXERCISE, field: 'parameters[1].min' },
      },
    ]);
  });

  it('waits for a new exercise that nobody has written in yet', () => {
    const content = addExercise(appeal.content, 'appeal', () => 'exercise-new');
    expect(statuses(reviewIntake(changed(appeal, content)))).toEqual([
      'incomplete',
      'pending',
      'passed',
      'passed',
    ]);
  });

  it.each([
    ['a name with a space', { name: 'cena netto' }],
    ['a step of zero', { step: 0 }],
    ['half of a whole number', { min: 0.5 }],
  ])('blocks a new exercise with %s', (_name, change) => {
    const added = addExercise(appeal.content, 'appeal', () => 'exercise-new');
    const content = changeParameter(added, 'exercise-new', 0, change);
    expect(statuses(reviewIntake(changed(appeal, content)))[0]).toBe('blocked');
  });

  it('shows the numbers that break a formula', () => {
    const answer = { ...elasticityExercise.answer, formula: 'dq / (dp - 5)' };
    const content = changeExercise(elasticity.content, EXERCISE, { answer });
    const review = reviewIntake(changed(elasticity, content));
    expect(statuses(review)).toEqual(['passed', 'blocked', 'passed', 'passed']);
    expect(problems(review)).toMatchObject([
      { code: 'division-by-zero', detail: expect.stringContaining('dp = 5') },
    ]);
  });

  it('blocks the word for a lecture slide in a source', () => {
    const sourceRef = { type: 'own-words', note: 'Slajd 3' } as const;
    const review = reviewIntake(
      changed(appeal, changeTopic(appeal.content, 'appeal', { sourceRef })),
    );
    expect(statuses(review)).toEqual(['blocked', 'not-required', 'passed', 'passed']);
    expect(problems(review)).toEqual([
      {
        gate: 1,
        code: 'bad-source',
        detail: null,
        place: { tab: 'map', itemId: 'appeal', field: 'sourceRef.note' },
      },
    ]);
  });

  it('blocks an e-mail address in a flashcard and does not repeat it', () => {
    const answer = english('Ask jan.testowy@example.com');
    const review = reviewIntake(
      changed(appeal, changeFlashcard(appeal.content, cardId, { answer })),
    );
    expect(statuses(review)).toEqual(['passed', 'not-required', 'blocked', 'passed']);
    expect(problems(review)).toMatchObject([
      { code: 'email', place: { tab: 'flashcards', itemId: cardId, field: 'answer.en' } },
    ]);
    expect(JSON.stringify(review)).not.toContain('testowy');
  });

  it('is not confused by a subject that is called like a folder', () => {
    const content = changeSubject(appeal.content, {
      title: { pl: 'Ćwiczenia', en: 'Exercises' },
      description: english(''),
    });
    const named = { ...content, subject: { ...content.subject, id: 'exercises' } };
    expect(problems(reviewIntake(changed(appeal, named)))).toMatchObject([
      { place: { tab: 'subject', itemId: null, field: 'description.en' } },
    ]);
  });

  it('is never silent about a set that the storage would refuse', () => {
    const content = changeTopic(appeal.content, 'appeal', { body: english('\ud83d') });
    const review = reviewIntake(changed(appeal, content));
    expect(review.ready).toBeNull();
    expect(problems(review)).toMatchObject([{ gate: 4, code: 'not-utf8' }]);
  });
});

describe('copied passages', () => {
  const words = (name: string) => Array.from({ length: 16 }, (_, at) => `${name}${at}`).join(' ');
  const body = { pl: `Wstęp. ${words('słowo')}, koniec.`, en: 'Own words.' };
  const definition = { pl: 'Własne słowa.', en: words('word') };
  const content = changeTerm(changeTopic(appeal.content, 'appeal', { body }), 'final-decision', {
    definition,
  });
  const copied = [words('słowo'), words('word'), words('word')].map((text) => ({
    path: 'topics[0].body.pl',
    text,
  }));
  const draft = newDraft(content, copied, 1);

  it('block the set where they stand now', () => {
    const review = reviewIntake(draft);
    expect(statuses(review)).toEqual(['blocked', 'not-required', 'passed', 'passed']);
    expect(problems(review)).toEqual([
      {
        gate: 1,
        code: 'copied',
        detail: words('słowo'),
        place: { tab: 'map', itemId: 'appeal', field: 'body.pl' },
      },
      {
        gate: 1,
        code: 'copied',
        detail: words('word'),
        place: { tab: 'glossary', itemId: 'final-decision', field: 'definition.en' },
      },
    ]);
    expect(review.ready).toBeNull();
  });

  it('clear one by one when the student rewrites them', () => {
    const one = changeTopic(content, 'appeal', { body: english('Mine.') });
    expect(problems(reviewIntake(changed(draft, one)))).toMatchObject([
      { place: { tab: 'glossary' } },
    ]);
    const both = changeTerm(one, 'final-decision', { definition: english('Mine.') });
    expect(reviewIntake(changed(draft, both)).ready).toEqual(both);
  });

  it('do not hide that a formula works', () => {
    const prompt = { pl: `${words('słowo')} {{dq}} {{dp}}`, en: elasticityExercise.prompt.en };
    const copying = changeExercise(elasticity.content, EXERCISE, { prompt });
    expect(statuses(reviewIntake(newDraft(copying, copied, 1)))).toEqual([
      'blocked',
      'passed',
      'passed',
      'passed',
    ]);
  });
});

describe('a formula preview', () => {
  const [exercise] = elasticity.content.subject.exercises;

  it('needs the numbers but not the texts', () => {
    if (exercise === undefined) throw new Error('expected an exercise');
    expect(runnableExercise({ ...exercise, title: { pl: '', en: '' } })).not.toBeNull();
    const [first] = exercise.parameters;
    if (first === undefined) throw new Error('expected a parameter');
    expect(runnableExercise({ ...exercise, parameters: [{ ...first, max: null }] })).toBeNull();
  });
});

describe('a saved draft', () => {
  it('is read back as it is, blank or not', () => {
    const blank = changed(
      elasticity,
      changeParameter(
        changeTopic(elasticity.content, 'elasticity', { title: { pl: '', en: '' } }),
        EXERCISE,
        0,
        { min: null, step: null },
      ),
    );
    expect(decode(intakeDraft, JSON.parse(JSON.stringify(blank)))).toEqual({
      ok: true,
      value: blank,
    });
  });
});
