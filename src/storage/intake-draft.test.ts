import { beforeEach, describe, expect, it } from 'vitest';
import { blankDraft, changeParameter, changeTopic } from '../domain/kb-intake/edit-intake';
import { newDraft } from '../domain/kb-intake/intake-draft';
import { reviewIntake } from '../domain/kb-intake/review-intake';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { countingIds, draftOf } from '../testing/sample-intake-draft';
import { appealReply, elasticityReply } from '../testing/sample-study-set';
import type { LocalDatabase } from './database';
import { deleteIntakeDraft, readIntakeDraft, saveIntakeDraft } from './intake-draft';

const NOW = 1_767_225_600_123;
const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;

let database: LocalDatabase;
beforeEach(() => {
  database = inMemoryDatabase();
});
const reopened = async () => {
  const draft = await readIntakeDraft(database);
  if (draft === null) throw new Error('expected a draft');
  return draft;
};

describe('the study set in progress', () => {
  it('starts empty and is one at most', async () => {
    expect(await readIntakeDraft(database)).toBeNull();
    await saveIntakeDraft(database, draftOf(appealReply));
    const next = { ...draftOf(elasticityReply), appliedAt: NOW };
    await saveIntakeDraft(database, next);
    await saveIntakeDraft(database, next);
    expect(await readIntakeDraft(database)).toEqual(next);
    await deleteIntakeDraft(database);
    await deleteIntakeDraft(database);
    expect(await readIntakeDraft(database)).toBeNull();
  });

  it('keeps blank texts and missing numbers', async () => {
    const blank = blankDraft(countingIds(), [], NOW);
    await saveIntakeDraft(database, blank);
    expect(await readIntakeDraft(database)).toEqual(blank);
    const draft = draftOf(elasticityReply);
    const numbers = { min: null, max: null, step: null };
    const content = changeParameter(draft.content, 'price-elasticity', 0, numbers);
    await saveIntakeDraft(database, { ...draft, content });
    expect(await readIntakeDraft(database)).toEqual({ ...draft, content });
  });

  it('still knows after a restart what was copied, and accepts a rewritten text', async () => {
    const passage = Array.from({ length: 20 }, (_, at) => `słowo${at}`).join(' ');
    const { content } = draftOf(appealReply);
    const body = { pl: passage, en: 'Own words.' };
    const copying = newDraft(
      changeTopic(content, 'appeal', { body }),
      [{ path: 'topics[0].body.pl', text: passage }],
      NOW,
    );
    await saveIntakeDraft(database, copying);
    const read = await reopened();
    expect(reviewIntake(read).gates[0]).toMatchObject({ status: 'blocked' });
    const own = { pl: 'Własne słowa.', en: 'Own words.' };
    await saveIntakeDraft(database, {
      ...read,
      content: changeTopic(read.content, 'appeal', { body: own }),
    });
    expect(reviewIntake(await reopened()).ready).not.toBeNull();
  });

  it('never holds an API key', async () => {
    const { content } = draftOf(appealReply);
    const body = { pl: `Klucz:\n${API_KEY}`, en: 'Text.' };
    const draft = newDraft(changeTopic(content, 'appeal', { body }), [], NOW);
    await saveIntakeDraft(database, { ...draft, copied: [`raz ${API_KEY}`] });
    expect(JSON.stringify(await database.select('SELECT * FROM intake_draft'))).not.toContain(
      'Ab1Ab1',
    );
    expect((await reopened()).content.subject.topics[0]?.body.pl).toBe('Klucz:\n[REDACTED]');
  });

  it('is refused when it is broken, without a word of the content', async () => {
    await saveIntakeDraft(database, draftOf(appealReply));
    await database.execute(
      `UPDATE intake_draft SET content = json_set(content, '$.sekret', 1, '$.flashcards', 2)`,
    );
    const error = await readIntakeDraft(database).catch((reason: unknown) => String(reason));
    expect(error).toContain('content.flashcards: wrong-type');
    expect(error).not.toContain('sekret');
  });
});
