import { beforeEach, describe, expect, it } from 'vitest';
import type { KbDraft } from '../domain/kb-contrib/draft';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { emptyExerciseDraft, sampleKbDrafts } from '../testing/sample-kb-drafts';
import type { LocalDatabase } from './database';
import { deleteKbDraft, importKbDraft, readKbDrafts, saveKbDraft } from './kb-drafts';

const NOW = 1_767_225_600_123;
const LAST_TIME = 253_402_300_799_999;
const DRAFT_ID = '0b9f3c52-6d1e-4c8a-9f07-2a5d8e41c3b6';
/** Made up, in the format of a real one. */
const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;
/** Some keys have only small letters and digits, so they pass for the id of a subject. */
const KEY_LIKE_ID = `sk-${'ab1'.repeat(10)}`;

const term = (change: Partial<KbDraft> = {}, note = 'Moje słowa.'): KbDraft => ({
  id: DRAFT_ID,
  subjectId: 'physics',
  content: {
    kind: 'term',
    term: {
      id: 'wave',
      term: { pl: 'fala', en: 'wave' },
      definition: { pl: '', en: '' },
      sourceRef: { type: 'own-words', note },
    },
  },
  updatedAt: NOW,
  ...change,
});

let database: LocalDatabase;
beforeEach(() => {
  database = inMemoryDatabase();
});

const save = (draft: KbDraft) => saveKbDraft(database, draft);
const rows = () => database.select<{ kind: string }[]>('SELECT * FROM kb_drafts ORDER BY id');
const failureOf = async (action: Promise<unknown>) =>
  String(await action.then(() => 'no error').catch((error: unknown) => error));

describe('drafts', () => {
  it('start empty', async () => {
    expect(await readKbDrafts(database)).toEqual([]);
  });

  it('read back every field of every kind, finished or not', async () => {
    const drafts = [...sampleKbDrafts(), emptyExerciseDraft()];
    for (const draft of drafts) await save(draft);
    expect(await readKbDrafts(database)).toEqual(drafts);
    expect((await rows()).map(({ kind }) => kind).sort()).toEqual([
      'exercise',
      'exercise',
      'term',
      'topic',
    ]);
  });

  it('come by subject, then time, then id', async () => {
    const id = (digit: number) => `${DRAFT_ID.slice(0, -1)}${digit}`;
    const inOrder = [
      term({ id: id(9), subjectId: 'algebra', updatedAt: 900 }),
      term({ id: id(8), updatedAt: 7 }),
      term({ id: id(1), updatedAt: 10 }),
      term({ id: id(2), updatedAt: 10 }),
    ];
    for (const draft of [...inOrder].reverse()) await save(draft);
    expect(await readKbDrafts(database)).toEqual(inOrder);
  });

  it('are replaced as a whole by the next save, even with an earlier clock', async () => {
    const [topic] = sampleKbDrafts('algebra');
    if (topic === undefined) throw new Error('expected a draft');
    const other = term({ id: emptyExerciseDraft().id });
    await save(term());
    await save(other);
    const next = { ...topic, id: DRAFT_ID, updatedAt: 5 };
    await save(next);
    await save(next);
    expect(await readKbDrafts(database)).toEqual([next, other]);
  });

  it('are deleted one by one, and deleting again changes nothing', async () => {
    const other = term({ id: emptyExerciseDraft().id });
    await save(term());
    await save(other);
    await deleteKbDraft(database, DRAFT_ID);
    await deleteKbDraft(database, DRAFT_ID);
    expect(await readKbDrafts(database)).toEqual([other]);
  });

  it.each([
    [1, 'incoming'],
    [0, 'local'],
    [-1, 'local'],
  ])('imported with a time %d ms from the one here, keep the %s one', async (offset, winner) => {
    const local = term();
    const incoming = term({ subjectId: 'algebra', updatedAt: NOW + offset }, 'Z pliku.');
    await importKbDraft(database, local);
    await importKbDraft(database, incoming);
    await importKbDraft(database, incoming);
    expect(await readKbDrafts(database)).toEqual([winner === 'local' ? local : incoming]);
  });
});

describe.each([
  ['saveKbDraft', saveKbDraft],
  ['importKbDraft', importKbDraft],
])('%s', (_name, write) => {
  it.each([
    ['at the start of a line', `Klucz:\n${API_KEY}`, 'Klucz:\n[REDACTED]'],
    ['after a tab', `Klucz:\t${API_KEY}`, 'Klucz:\t[REDACTED]'],
    ['in quotes', `"${API_KEY}"`, '"[REDACTED]"'],
    ['before a backslash', `${API_KEY}\\n`, '[REDACTED]\\n'],
  ])('replaces an API key %s before any SQL', async (_place, note, expected) => {
    const sent: unknown[] = [];
    const spied: LocalDatabase = {
      ...database,
      execute: (query, values) => {
        sent.push(query, values);
        return database.execute(query, values);
      },
    };
    await write(spied, term({}, note));
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toContain(API_KEY);
    expect(await readKbDrafts(database)).toEqual([term({}, expected)]);
  });

  it('drops fields that a draft does not have', async () => {
    const { content } = term();
    const careless = { ...term(), token: API_KEY, content: { ...content, [API_KEY]: 1 } };
    await write(database, careless);
    expect(await readKbDrafts(database)).toEqual([term()]);
    expect(JSON.stringify(await rows())).not.toContain(API_KEY);
  });

  it.each<[string, object]>([
    ['an API key as the subject', { subjectId: KEY_LIKE_ID }],
    ['an API key as the id', { id: API_KEY }],
    ['an unknown kind', { content: { kind: API_KEY } }],
    ['a time after the year 9999', { updatedAt: LAST_TIME + 1 }],
  ])('refuses %s without SQL and without repeating the value', async (_name, change) => {
    const untouchable: LocalDatabase = {
      ...database,
      execute: () => {
        throw new Error('reached SQL');
      },
    };
    const failure = await failureOf(write(untouchable, { ...term(), ...change }));
    expect(failure).toMatch(
      /(?:subjectId|id|content\.kind|updatedAt): (?:bad-format|out-of-range)/,
    );
    expect(failure).not.toContain(API_KEY);
    expect(failure).not.toContain(KEY_LIKE_ID);
  });
});

describe('the schema', () => {
  const insert = (change: Record<string, string | number | null>) => {
    const good = { id: 'new', subject_id: 's', kind: 'term', content: '{"kind":"term"}' };
    const row = { ...good, updated_at: 0, ...change };
    const columns = Object.keys(row);
    return database.execute(
      `INSERT INTO kb_drafts (${columns.join()}) VALUES (${columns.map(() => '?').join()})`,
      Object.values(row),
    );
  };

  // Each refused row stands next to the closest one that is fine.
  it.each<[Parameters<typeof insert>[0], Parameters<typeof insert>[0]]>([
    [{ id: null }, {}],
    [{ id: DRAFT_ID }, { id: 'other' }],
    [{ subject_id: null }, { subject_id: 'dropped-from-the-kb' }],
    [{ kind: null }, {}],
    [{ kind: 'topic' }, { kind: 'topic', content: '{"kind":"topic"}' }],
    [
      { kind: 'subject', content: '{"kind":"subject"}' },
      { kind: 'exercise', content: '{"kind":"exercise"}' },
    ],
    [{ content: null }, {}],
    [{ content: '{}' }, {}],
    [{ content: '{"kind":null}' }, {}],
    [{ content: '{"kind":["term"]}' }, {}],
    [{ content: '{"term":{"kind":"term"}}' }, { content: '{"term":{},"kind":"term"}' }],
    [{ content: '{"kind":"term"' }, {}],
    [{ content: '' }, {}],
    [{ content: '[{"kind":"term"}]' }, {}],
    [{ content: '"term"' }, {}],
    [{ updated_at: -1 }, { updated_at: 0 }],
    [{ updated_at: 0.5 }, { updated_at: 1 }],
    [{ updated_at: 'now' }, {}],
    [{ updated_at: LAST_TIME + 1 }, { updated_at: LAST_TIME }],
  ])('refuses %j and accepts %j', async (bad, good) => {
    await save(term());
    await expect(insert(bad)).rejects.toThrow(
      /constraint failed|cannot store (?:REAL|TEXT)|malformed JSON/,
    );
    expect(await rows()).toHaveLength(1);
    await insert(good);
    expect(await rows()).toHaveLength(2);
  });
});

describe('a damaged file', () => {
  it.each([
    [`content = '{"kind":"term","${API_KEY}'`, 'content: not-json'],
    [`content = '${API_KEY}'`, 'content: not-json'],
    [`content = '{"kind":"${API_KEY}"}'`, 'content.kind: out-of-range'],
    [`content = '["${API_KEY}"]'`, 'content.kind: out-of-range'],
    [
      `content = json_set(content, '$."${API_KEY}"', '${API_KEY}')`,
      'broken draft: content: unknown-field',
    ],
    [`content = json_set(content, '$.term.id', json('["${API_KEY}"]'))`, 'content.term.id'],
    [`subject_id = '${KEY_LIKE_ID}'`, 'subjectId: bad-format'],
    [`id = '${API_KEY}'`, 'id: bad-format'],
    [`updated_at = ${LAST_TIME + 1}`, 'updatedAt: out-of-range'],
  ])('is reported without its content instead of read: %s', async (damage, named) => {
    await save(term());
    await database.execute('PRAGMA ignore_check_constraints = ON');
    await database.execute(`UPDATE kb_drafts SET ${damage}`);
    const failure = await failureOf(readKbDrafts(database));
    expect(failure).toMatch(/^RangeError: SQLite holds a broken draft/);
    expect(failure).toContain(named);
    expect(failure).not.toContain(API_KEY);
    expect(failure).not.toContain(KEY_LIKE_ID);
  });
});
