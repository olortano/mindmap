import { describe, expect, it } from 'vitest';
import { countingIds, draftOf } from '../../testing/sample-intake-draft';
import { appealReply, elasticityReply } from '../../testing/sample-study-set';
import {
  addExercise,
  addFlashcard,
  addParameter,
  addTerm,
  addTopic,
  blankDraft,
  changeExercise,
  changeFlashcard,
  changeParameter,
  changeSubject,
  changeTerm,
  changeTopic,
  linkTerm,
  moveTopic,
  possibleParents,
  removeExercise,
  removeFlashcard,
  removeParameter,
  removeTerm,
  removeTopic,
} from './edit-intake';
import { editDraft, type UnfinishedSet } from './intake-draft';
import { reviewIntake } from './review-intake';

const NOW = 1_767_225_600_000;
const text = (value: string) => ({ pl: `${value} (pl)`, en: value });

const appeal = draftOf(appealReply).content;
const elasticity = draftOf(elasticityReply).content;

const tree = ({ subject }: UnfinishedSet) =>
  subject.mindMap.nodes.map(({ id, parentId, label }) => [id, parentId, label.en]);
const topicIds = ({ subject }: UnfinishedSet) => subject.topics.map(({ id }) => id);

describe('a draft without any material', () => {
  const blank = blankDraft(countingIds(), ['subject'], NOW);

  it('has one empty topic with one empty flashcard, and only waits for texts', () => {
    expect(topicIds(blank.content)).toEqual(['topic-1']);
    expect(blank.content.flashcards).toMatchObject([
      { id: 'flashcard-2', topicId: 'topic-1', question: { pl: '', en: '' } },
    ]);
    expect(blank).toMatchObject({ copied: [], appliedAt: null, updatedAt: NOW });
    expect(blank.content.subject.id).toBe('subject-2');
    expect(reviewIntake(blank).gates.map(({ status }) => status)).toEqual([
      'incomplete',
      'not-required',
      'passed',
      'passed',
    ]);
  });

  it('is ready once every text is written, exercises and terms included', () => {
    const newId = countingIds();
    const [write, ...others] = [
      (set: UnfinishedSet) =>
        changeSubject(set, { title: text('Optics'), description: text('Light.') }),
      (set: UnfinishedSet) =>
        changeTopic(set, 'topic-1', {
          title: text('Lens'),
          summary: text('It bends light.'),
          body: text('A lens has a focus.'),
        }),
      (set: UnfinishedSet) =>
        changeFlashcard(set, 'flashcard-2', { question: text('What?'), answer: text('A lens.') }),
      (set: UnfinishedSet) => addTerm(set, 'topic-1', newId),
      (set: UnfinishedSet) =>
        changeTerm(set, 'term-3', { term: text('focus'), definition: text('A point.') }),
      (set: UnfinishedSet) => addExercise(set, 'topic-1', newId),
      (set: UnfinishedSet) =>
        changeExercise(set, 'exercise-4', {
          title: text('Power'),
          prompt: text('The focal length is {{f}} m.'),
          answer: {
            formula: '1 / f',
            unit: 'D',
            tolerance: { type: 'relative', value: 0.01 },
          },
        }),
      (set: UnfinishedSet) =>
        changeParameter(set, 'exercise-4', 0, { name: 'f', min: 1, max: 5, unit: 'm' }),
    ];
    const start = blankDraft(newId, [], NOW).content;
    const set = others.reduce((current, change) => change(current), write?.(start) ?? start);
    const draft = editDraft(blank, set, [], NOW + 1);
    expect(reviewIntake(draft)).toMatchObject({
      gates: [1, 2, 3, 4].map((gate) => ({ gate, status: 'passed', problems: [] })),
      ready: { subject: { id: 'optics' } },
    });
    expect(tree(set)).toEqual([
      ['root', null, 'Optics'],
      ['topic-1', 'root', 'Lens'],
    ]);
    expect(set.subject.topics[0]?.glossaryIds).toEqual(['term-3']);
  });
});

describe('topics', () => {
  it('go below another topic or right below the subject', () => {
    const newId = countingIds();
    const added = addTopic(addTopic(appeal, 'appeal', newId), null, newId);
    expect(tree(added).slice(-2)).toEqual([
      ['topic-1', 'appeal', ''],
      ['topic-2', 'root', ''],
    ]);
    expect(topicIds(added).slice(-2)).toEqual(['topic-1', 'topic-2']);
  });

  it('never go below themselves', () => {
    const added = addTopic(appeal, 'appeal-deadline', countingIds());
    expect(possibleParents(added, 'appeal')).toEqual([]);
    expect(possibleParents(added, 'appeal-deadline')).toEqual(['appeal']);
    expect(moveTopic(added, 'appeal', 'topic-1')).toBe(added);
    expect(moveTopic(added, 'appeal', 'appeal')).toBe(added);
    expect(tree(moveTopic(added, 'topic-1', 'appeal'))[3]?.[1]).toBe('appeal');
    expect(tree(moveTopic(added, 'topic-1', null))[3]?.[1]).toBe('root');
  });

  it('leave what they had to the topic above them', () => {
    const newId = countingIds();
    const three = addExercise(addTopic(appeal, 'appeal-deadline', newId), 'appeal-deadline', newId);
    const removed = removeTopic(three, 'appeal-deadline');
    expect(tree(removed).map(([id, parentId]) => [id, parentId])).toEqual([
      ['root', null],
      ['appeal', 'root'],
      ['topic-1', 'appeal'],
    ]);
    expect(topicIds(removed)).toEqual(['appeal', 'topic-1']);
    expect(removed.flashcards.map(({ topicId }) => topicId)).toEqual(['appeal', 'appeal']);
    expect(removed.subject.exercises.map(({ topicId }) => topicId)).toEqual(['appeal']);
  });

  it('leave it to the first remaining topic when only the subject is above them', () => {
    const removed = removeTopic(appeal, 'appeal');
    expect(tree(removed).map(([id, parentId]) => [id, parentId])).toEqual([
      ['root', null],
      ['appeal-deadline', 'root'],
    ]);
    expect(new Set(removed.flashcards.map(({ topicId }) => topicId))).toEqual(
      new Set(['appeal-deadline']),
    );
    expect(removeTopic(removed, 'appeal-deadline')).toBe(removed);
  });
});

describe('the rest of a set', () => {
  it('loses a term everywhere', () => {
    const removed = removeTerm(appeal, 'final-decision');
    expect(removed.subject.glossary).toEqual([]);
    expect(removed.subject.topics.flatMap(({ glossaryIds }) => glossaryIds)).toEqual([]);
  });

  it('shows a term on the topics that the student picks', () => {
    const idsOf = ({ subject }: UnfinishedSet) =>
      subject.topics.map(({ glossaryIds }) => glossaryIds);
    const linked = linkTerm(appeal, 'appeal-deadline', 'final-decision', true);
    expect(idsOf(linked)).toEqual([['final-decision'], ['final-decision']]);
    expect(linkTerm(linked, 'appeal-deadline', 'final-decision', true)).toEqual(linked);
    expect(idsOf(linkTerm(linked, 'appeal', 'final-decision', false))).toEqual([
      [],
      ['final-decision'],
    ]);
  });

  it('changes and removes only the item that is meant', () => {
    const [first, second] = appeal.flashcards;
    const answer = text('Seven days.');
    expect(changeFlashcard(appeal, second?.id ?? '', { answer }).flashcards).toEqual([
      first,
      { ...second, answer },
    ]);
    expect(removeFlashcard(appeal, first?.id ?? '').flashcards).toEqual([second]);
    expect(removeExercise(elasticity, 'price-elasticity').subject.exercises).toEqual([]);
    const [exercise] = elasticity.subject.exercises;
    const added = addParameter(elasticity, 'price-elasticity');
    expect(added.subject.exercises[0]?.parameters).toMatchObject([
      { name: 'dq' },
      { name: 'dp' },
      { name: '', min: null, max: null },
    ]);
    expect(removeParameter(added, 'price-elasticity', 2).subject.exercises).toEqual([exercise]);
  });

  it('gives new items a source that the gates accept, and nothing else that is wrong', () => {
    const newId = countingIds();
    const set = addExercise(
      addTerm(addFlashcard(addTopic(appeal, null, newId), 'appeal', newId), null, newId),
      'appeal',
      newId,
    );
    const [first] = reviewIntake(editDraft(draftOf(appealReply), set, [], NOW)).gates;
    expect(first?.status).toBe('incomplete');
    expect(first?.problems.map(({ place }) => place?.field)).not.toContain('sourceRef.note');
  });
});

describe('the subject id', () => {
  const draft = draftOf(appealReply, NOW);
  const renamed = changeSubject(draft.content, { title: text('Optics') });

  it('follows the title and avoids the subjects in the app until the set is applied', () => {
    expect(draft.content.subject.id).toBe('administrative-procedure');
    expect(editDraft(draft, renamed, [], NOW).content.subject.id).toBe('optics');
    expect(editDraft(draft, renamed, ['optics'], NOW).content.subject.id).toBe('optics-2');
  });

  it('stays from then on, because progress is saved by it', () => {
    const applied = { ...draft, appliedAt: NOW };
    const taken = ['administrative-procedure', 'optics'];
    const { content } = editDraft(applied, renamed, taken, NOW);
    expect(content.subject).toMatchObject({
      id: 'administrative-procedure',
      title: text('Optics'),
    });
  });

  it('moves away from a subject that came into the app later', () => {
    const { content } = editDraft(draft, draft.content, ['administrative-procedure'], NOW);
    expect(content.subject.id).toBe('administrative-procedure-2');
  });

  it('comes with a new time for every version, even with an earlier clock', () => {
    expect(editDraft(draft, renamed, [], NOW - 5).updatedAt).toBe(NOW + 1);
    expect(editDraft(draft, renamed, [], NOW + 5).updatedAt).toBe(NOW + 5);
    expect(editDraft(draft, draft.content, [], NOW + 5)).toBe(draft);
  });
});
