import { beforeEach, describe, expect, it } from 'vitest';
import { reviewCardsOf, reviewQueue } from '../domain/cards/cards';
import {
  changeFlashcard,
  changeSubject,
  changeTopic,
  type IntakeItemKind,
} from '../domain/kb-intake/edit-intake';
import { editDraft, type IntakeDraft } from '../domain/kb-intake/intake-draft';
import { reviewIntake } from '../domain/kb-intake/review-intake';
import type { StudySetContent } from '../domain/kb-intake/study-set';
import { progressOf, recordReview } from '../domain/progress/card-progress';
import { parseSnapshot } from '../domain/snapshot/snapshot';
import { starterSubjects } from '../kb/starter-subjects';
import type { LocalDatabase } from '../storage/database';
import { readIntakeDraft, saveIntakeDraft } from '../storage/intake-draft';
import { saveProgress } from '../storage/progress';
import { importSnapshot } from '../storage/snapshot';
import { readStudySets, saveStudySet } from '../storage/study-sets';
import { saveStarterSubjects } from '../storage/subjects';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { draftOf } from '../testing/sample-intake-draft';
import { appealReply, elasticityReply, sampleStudySet } from '../testing/sample-study-set';
import { applyIntakeDraft, newIntakeId, studySetFile, takenSubjectIds } from './intake-session';
import { readSavedData } from './session';

const NOW = 1_767_225_600_000;
const draft = draftOf(appealReply, NOW);
const cardId = draft.content.flashcards[0]?.id ?? '';

let database: LocalDatabase;
beforeEach(async () => {
  database = inMemoryDatabase();
  await saveStarterSubjects(database, starterSubjects());
});

const apply = async (next: IntakeDraft, now = NOW) =>
  applyIntakeDraft(database, next, takenSubjectIds(await readSavedData(database)), now);

function readyOf(from: IntakeDraft): StudySetContent {
  const { ready } = reviewIntake(from);
  if (ready === null) throw new Error('expected a finished draft');
  return ready;
}

describe('applying a study set', () => {
  it('adds it after the starter subjects, which have no flashcards', async () => {
    const { saved, subjectId } = await apply(draft);
    expect(subjectId).toBe('administrative-procedure');
    expect(saved.subjects.map(({ id, flashcards }) => [id, flashcards.length])).toEqual([
      ['microeconomics', 0],
      ['statistics', 0],
      ['administrative-procedure', 2],
    ]);
    expect(saved.intakeDraft).toEqual({ ...draft, appliedAt: NOW });
  });

  it('again leaves one set with the new texts and the old progress', async () => {
    const first = await apply(draft);
    const card = { subjectId: first.subjectId, cardId: `flashcard:${cardId}` };
    const progress = recordReview(card, null, 'good', NOW);
    await saveProgress(database, progress);

    const applied = first.saved.intakeDraft;
    if (applied === null) throw new Error('expected a draft');
    const title = { pl: 'Odwołania', en: 'Appeals' };
    const answer = { pl: 'Dwa tygodnie.', en: 'Two weeks.' };
    const next = editDraft(
      applied,
      changeFlashcard(changeSubject(applied.content, { title }), cardId, { answer }),
      takenSubjectIds(first.saved),
      NOW + 1,
    );
    const { saved, subjectId } = await apply(next, NOW + 2);

    expect(subjectId).toBe(first.subjectId);
    expect(saved.progress).toEqual([progress]);
    expect(await readStudySets(database)).toHaveLength(1);
    const own = saved.subjects.find(({ id }) => id === subjectId);
    expect(own).toMatchObject({ title, flashcards: [{ id: cardId, answer }, {}] });
    if (own === undefined) throw new Error('expected the subject');
    const byCard = progressOf(saved.progress, subjectId);
    const queue = reviewQueue(reviewCardsOf(own, byCard), byCard, NOW + 1);
    expect(queue[0]?.kind).toBe('flashcard');
    expect(queue.map(({ id }) => id)).not.toContain(card.cardId);
  });

  it('never replaces a subject that came into the app after the last edit', async () => {
    const other = sampleStudySet('administrative-procedure');
    await saveStudySet(database, other);
    const { subjectId, saved } = await apply(draft);
    expect(subjectId).toBe('administrative-procedure-2');
    expect(saved.intakeDraft?.content.subject.id).toBe(subjectId);
    expect(await readStudySets(database)).toContainEqual(other);
  });

  it('is refused while something is wrong, and changes nothing', async () => {
    const content = changeTopic(draft.content, 'appeal', { title: { pl: '', en: '' } });
    await expect(apply({ ...draft, content })).rejects.toThrow('mistakes');
    expect(await readStudySets(database)).toEqual([]);
    expect(await readIntakeDraft(database)).toBeNull();
  });

  it('leaves the draft as it was when the database refuses the set', async () => {
    await saveIntakeDraft(database, draft);
    const failing: LocalDatabase = {
      select: (query, values) => database.select(query, values),
      execute: async (query, values) => {
        if (query.includes('applied_study_sets')) throw new Error('disk full');
        return database.execute(query, values);
      },
    };
    await expect(applyIntakeDraft(failing, draft, [], NOW + 1)).rejects.toThrow('disk full');
    expect(await readIntakeDraft(database)).toEqual(draft);
  });

  it('after the app closed halfway still leaves one set', async () => {
    await saveIntakeDraft(database, { ...draft, appliedAt: NOW });
    await saveStudySet(database, { ...readyOf(draft), appliedAt: NOW });
    const reopened = await readSavedData(database);
    if (reopened.intakeDraft === null) throw new Error('expected a draft');
    await apply(reopened.intakeDraft, NOW + 1);
    expect(await readStudySets(database)).toHaveLength(1);
  });
});

it('puts an own set in the place of a subject with the same id', async () => {
  const own = sampleStudySet('statistics');
  await saveStudySet(database, own);
  const { subjects } = await readSavedData(database);
  expect(subjects.map(({ id }) => id)).toEqual(['microeconomics', 'statistics']);
  expect(subjects[1]).toEqual({ ...own.subject, flashcards: own.flashcards });
});

describe('the file for another computer', () => {
  it('brings the whole set to a friend and nothing else', async () => {
    const elasticity = draftOf(elasticityReply, NOW);
    const { fileName, text } = studySetFile(readyOf(elasticity), elasticity.updatedAt, NOW + 5);
    expect(fileName).toBe('mindmap-elasticity-of-demand.json');
    const parsed = parseSnapshot(text);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));

    const friend = inMemoryDatabase();
    await importSnapshot(friend, parsed.snapshot);
    await importSnapshot(friend, parsed.snapshot);
    const saved = await readSavedData(friend);
    const { subject, flashcards } = readyOf(elasticity);
    expect(saved).toEqual({
      ...(await readSavedData(inMemoryDatabase())),
      subjects: [{ ...subject, flashcards }],
    });
  });

  it('of a later version replaces the earlier one', async () => {
    const friend = inMemoryDatabase();
    const later = editDraft(
      { ...draft, appliedAt: NOW },
      changeSubject(draft.content, { description: { pl: 'Nowy opis.', en: 'New.' } }),
      [],
      NOW,
    );
    for (const version of [later, draft]) {
      const { text } = studySetFile(readyOf(version), version.updatedAt, NOW);
      const parsed = parseSnapshot(text);
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
      await importSnapshot(friend, parsed.snapshot);
    }
    const [set] = await readStudySets(friend);
    expect(set?.subject.description.en).toBe('New.');
  });
});

it('gives new items ids that the gates accept and that do not repeat', () => {
  const kinds: IntakeItemKind[] = ['topic', 'flashcard', 'term', 'exercise'];
  const ids = kinds.flatMap((kind) => Array.from({ length: 50 }, () => newIntakeId(kind)));
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^(?:topic|flashcard|term|exercise)-[0-9a-f]{8}$/);
});
