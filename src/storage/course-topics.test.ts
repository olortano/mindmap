import { beforeEach, describe, expect, it } from 'vitest';
import { topicRecord } from '../domain/course/decode-topic';
import type { TopicFile, TopicRecord } from '../domain/course/topic';
import { decode } from '../domain/decoding/decoder';
import { inMemoryDatabase } from '../testing/in-memory-database';
import {
  listed,
  sampleTopic,
  sampleTopicFile,
  sampleTopicMap,
  topicId,
} from '../testing/sample-topics';
import {
  deleteTopic,
  deleteTopicFile,
  importTopic,
  orderTopics,
  readTopicFiles,
  readTopicRecords,
  readTopics,
  saveTopic,
  saveTopicFile,
  saveTopicMap,
} from './course-topics';
import type { LocalDatabase } from './database';

const LAST_TIME = 253_402_300_799_999;
const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;
const TABLES = ['course_topics', 'topic_files', 'topic_maps'] as const;

let database: LocalDatabase;
beforeEach(() => {
  database = inMemoryDatabase();
});

async function save(topic: TopicRecord): Promise<void> {
  await saveTopic(database, topic);
  for (const file of topic.files) await saveTopicFile(database, topic.id, file);
  if (topic.map !== null) await saveTopicMap(database, topic.id, topic.map);
}

const counts = () =>
  Promise.all(
    TABLES.map(async (table) => (await database.select<object[]>(`SELECT * FROM ${table}`)).length),
  );
const order = async () => (await readTopics(database)).map(({ id }) => Number(id.at(-1)));
const failureOf = async (action: Promise<unknown>) =>
  String(await action.then(() => 'no error').catch((error: unknown) => error));

describe('topics', () => {
  it('start empty', async () => {
    expect(await readTopics(database)).toEqual([]);
    expect(await readTopicRecords(database)).toEqual([]);
    expect(await readTopicFiles(database, topicId(1))).toEqual([]);
  });

  it('read back every field, by subject and in the order of the student', async () => {
    const files = [
      sampleTopicFile('b.pdf', 0),
      sampleTopicFile('a.md', 5),
      sampleTopicFile('c', 5),
    ];
    const topics = [
      sampleTopic(4, { subjectId: 'optics', label: '', updatedAt: LAST_TIME }),
      sampleTopic(3, { position: 0, files, map: null }),
      sampleTopic(1, { position: 1, files: [] }),
      sampleTopic(2, { position: 1, map: { ...sampleTopicMap(2), madeBy: 'model' } }),
    ];
    for (const topic of topics.toReversed()) {
      await save({ ...topic, files: topic.files.toReversed() });
    }
    expect(await readTopicRecords(database)).toEqual(topics);
    expect(await readTopics(database)).toEqual(topics.map(listed));
    expect(await readTopicFiles(database, topicId(3))).toEqual(files);
  });

  it('keep their files and their map when the title changes', async () => {
    await save(sampleTopic());
    const { files: _files, map: _map, ...topic } = sampleTopic();
    await saveTopic(database, { ...topic, title: 'Ruch zmienny', updatedAt: 201 });
    expect(await readTopicRecords(database)).toEqual([
      sampleTopic(1, { title: 'Ruch zmienny', updatedAt: 201 }),
    ]);
  });

  it('are ordered by one statement, and only in their subject', async () => {
    for (const digit of [1, 2, 3]) await save(sampleTopic(digit));
    await save(sampleTopic(4, { subjectId: 'optics' }));
    let statements = 0;
    const counting: LocalDatabase = {
      ...database,
      execute: (query, values) => {
        statements += 1;
        return database.execute(query, values);
      },
    };
    const ids = [3, 1, 4, 2, 9].map(topicId);
    await orderTopics(counting, 'physics', ids, 500);
    expect(statements).toBe(1);
    expect(await order()).toEqual([4, 3, 1, 2]);
    expect((await readTopics(database)).map(({ updatedAt }) => updatedAt)).toEqual([
      200, 500, 500, 500,
    ]);
  });

  it('are deleted with their files and their map, and only they', async () => {
    await save(sampleTopic(1));
    await save(sampleTopic(2));
    expect(await counts()).toEqual([2, 2, 2]);
    await deleteTopic(database, topicId(1));
    expect(await readTopicRecords(database)).toEqual([sampleTopic(2)]);
    expect(await counts()).toEqual([1, 1, 1]);
  });
});

describe('the files of a topic', () => {
  it('are replaced by one with the same name', async () => {
    await save(sampleTopic());
    const again: TopicFile = {
      name: 'wykład 3.pptx',
      format: 'text',
      pages: [{ number: 1, text: 'Nowa wersja' }],
      addedAt: 100,
    };
    await saveTopicFile(database, topicId(1), again);
    expect(await readTopicFiles(database, topicId(1))).toEqual([again]);
  });

  it('are deleted by name, in one topic only', async () => {
    const files = [sampleTopicFile('a.pdf'), sampleTopicFile('b.pdf')];
    await save(sampleTopic(1, { files }));
    await save(sampleTopic(2, { files }));
    await deleteTopicFile(database, topicId(1), 'a.pdf');
    expect((await readTopics(database)).map(({ files }) => files.map(({ name }) => name))).toEqual([
      ['b.pdf'],
      ['a.pdf', 'b.pdf'],
    ]);
  });

  it('do not load their text for a list', async () => {
    await save(sampleTopic(1, { map: null }));
    const seen: unknown[] = [];
    const watched: LocalDatabase = {
      ...database,
      select: async <T>(query: string, values?: unknown[]) => {
        const rows = await database.select<T>(query, values);
        seen.push(rows);
        return rows;
      },
    };
    await readTopics(watched);
    expect(JSON.stringify(seen)).toContain('wykład 3.pptx');
    expect(JSON.stringify(seen)).not.toContain('Prędkość');
  });
});

it('replaces the map of a topic', async () => {
  await save(sampleTopic());
  const again = { ...sampleTopicMap(1, [], 100), madeBy: 'model' } as const;
  await saveTopicMap(database, topicId(1), again);
  expect((await readTopicRecords(database))[0]?.map).toEqual(again);
});

describe('what does not belong to a topic', () => {
  it('is refused: a file or a map of a topic that is not here', async () => {
    await expect(saveTopicFile(database, topicId(1), sampleTopicFile())).rejects.toThrow(
      'FOREIGN KEY constraint failed',
    );
    await expect(saveTopicMap(database, topicId(1), sampleTopicMap(1))).rejects.toThrow(
      'FOREIGN KEY constraint failed',
    );
    expect(await counts()).toEqual([0, 0, 0]);
  });

  it('is refused: the map of another topic', async () => {
    await save(sampleTopic(1));
    await expect(saveTopicMap(database, topicId(1), sampleTopicMap(2))).rejects.toThrow(
      'set.subject.id: out-of-range',
    );
    expect(await readTopicRecords(database)).toEqual([sampleTopic(1)]);
  });
});

describe('an import', () => {
  const local = sampleTopic(1, {
    files: ['newer', 'older', 'only here', 'same'].map((name) => sampleTopicFile(name)),
  });
  const pages = [{ number: 1, text: 'Z pliku' }];
  const fromFile = (name: string, addedAt: number) => ({
    ...sampleTopicFile(name, addedAt),
    pages,
  });
  const later: TopicRecord = {
    ...sampleTopic(1, { title: 'Nowy tytuł', updatedAt: 201 }),
    files: [
      fromFile('older', 199),
      fromFile('same', 200),
      fromFile('newer', 201),
      fromFile('added', 1),
    ],
    map: { ...sampleTopicMap(1, [], 201), madeBy: 'model' },
  };
  const merged: TopicRecord = {
    ...later,
    files: [
      fromFile('added', 1),
      sampleTopicFile('older'),
      sampleTopicFile('only here'),
      sampleTopicFile('same'),
      fromFile('newer', 201),
    ],
  };

  it('takes what is later, adds what is missing and deletes nothing', async () => {
    await save(local);
    await importTopic(database, later);
    expect(await readTopicRecords(database)).toEqual([merged]);
    await importTopic(database, later);
    expect(await readTopicRecords(database)).toEqual([merged]);
  });

  it.each([199, 200])('keeps a topic and a map from 200 when the file is from %s', async (time) => {
    await save(local);
    const map = { ...sampleTopicMap(1, [], time), madeBy: 'model' } as const;
    const change = { title: 'x', updatedAt: time, files: [] };
    await importTopic(database, sampleTopic(1, { ...change, map }));
    await importTopic(database, sampleTopic(1, { ...change, map: null }));
    expect(await readTopicRecords(database)).toEqual([local]);
  });

  it('finishes after an interruption at any statement', async () => {
    const statements = 2 + later.files.length;
    for (let allowed = 0; allowed <= statements; allowed += 1) {
      database = inMemoryDatabase();
      await save(local);
      let left = allowed;
      const failing: LocalDatabase = {
        ...database,
        execute: async (query, values) => {
          if (left === 0) throw new Error('interrupted');
          left -= 1;
          return database.execute(query, values);
        },
      };
      const failure = await failureOf(importTopic(failing, later));
      expect(failure).toBe(allowed < statements ? 'Error: interrupted' : 'no error');
      await importTopic(database, later);
      expect(await readTopicRecords(database)).toEqual([merged]);
    }
  });
});

describe('SQLite', () => {
  it.each([
    "UPDATE course_topics SET label = 'ż' || printf('%.40c', 'a')",
    "UPDATE course_topics SET title = ' '",
    "UPDATE course_topics SET title = printf('%.121c', 'a')",
    'UPDATE course_topics SET position = -1',
    'UPDATE course_topics SET updated_at = -1',
    `UPDATE course_topics SET updated_at = ${LAST_TIME + 1}`,
    "UPDATE topic_files SET name = ''",
    "UPDATE topic_files SET format = 'transcript'",
    "UPDATE topic_files SET pages = '[]'",
    "UPDATE topic_files SET pages = '{}'",
    "UPDATE topic_files SET pages = 'x'",
    'UPDATE topic_files SET added_at = 0.5',
    "UPDATE topic_files SET topic_id = 'other'",
    "UPDATE topic_maps SET topic_id = 'other'",
    "UPDATE topic_maps SET made_by = 'friend'",
    "UPDATE topic_maps SET sources = '{}'",
    "UPDATE topic_maps SET subject = '[]'",
    "UPDATE topic_maps SET flashcards = 'x'",
    'UPDATE topic_maps SET made_at = -1',
  ])('refuses %s', async (statement) => {
    await save(sampleTopic());
    await expect(database.execute(statement)).rejects.toThrow(/constraint failed|cannot store/);
  });

  it('accepts everything that the decoder of an import accepts', async () => {
    const texts = ['\u0000', '\u0000a', 'a\u0000b', '\u200B', "'; DROP TABLE topic_files; --", '"'];
    const long = ['🚀'.repeat(20), '🚀'.repeat(60), ' '];
    let accepted = 0;
    for (const text of [...texts, ...long]) {
      const pages = [{ number: 1, text }];
      const changes: Partial<TopicRecord>[] = [
        { label: text },
        { title: text },
        { files: [{ ...sampleTopicFile(text), pages }] },
      ];
      for (const change of changes) {
        const result = decode(topicRecord, sampleTopic(1, change));
        if (!result.ok) continue;
        accepted += 1;
        const fresh = inMemoryDatabase();
        await importTopic(fresh, result.value);
        expect(await readTopicRecords(fresh)).toEqual([result.value]);
      }
    }
    expect(accepted).toBeGreaterThan(20);
  });
});

describe('a damaged file', () => {
  it.each([
    [`UPDATE course_topics SET subject_id = '${API_KEY} x'`, 'subjectId: bad-format'],
    [`UPDATE topic_files SET pages = '${API_KEY} x'`, 'files[0].pages: missing'],
    [
      `UPDATE topic_files SET pages = json_set(pages, '$[0]."${API_KEY} x"', 1)`,
      'content: unknown-field',
    ],
    [`UPDATE topic_maps SET subject = '{"id": "${API_KEY} x"}'`, 'map.set.subject.id: bad-format'],
    [`UPDATE topic_maps SET sources = '["${API_KEY} x"]'`, 'map.sources[0]: wrong-type'],
  ])('is reported without its content instead of read: %s', async (damage, named) => {
    await save(sampleTopic());
    await database.execute('PRAGMA ignore_check_constraints = ON');
    await database.execute(damage);
    const failure = await failureOf(readTopicRecords(database));
    expect(failure).toMatch(/^RangeError: SQLite holds a broken topic/);
    expect(failure).toContain(named);
    expect(failure).not.toContain('Ab1');
  });
});

describe('a pasted API key', () => {
  const secret = `x ${API_KEY}`;
  const [card] = sampleTopicMap(1).set.flashcards;
  if (card === undefined) throw new Error('expected a flashcard');
  const topic = sampleTopic(1, {
    label: API_KEY.slice(0, 40),
    title: secret,
    files: [{ ...sampleTopicFile(secret), pages: [{ number: 1, text: `a\n${API_KEY}` }] }],
    map: {
      ...sampleTopicMap(1),
      sources: [{ name: secret, addedAt: 200 }],
      set: {
        ...sampleTopicMap(1).set,
        flashcards: [{ ...card, answer: { pl: secret, en: secret } }],
      },
    },
  });

  it.each<[string, (topic: TopicRecord) => Promise<void>]>([
    ['saved', save],
    ['imported', (record) => importTopic(database, record)],
  ])('does not come into SQLite when the topic is %s', async (_name, write) => {
    await write(topic);
    const rows = await Promise.all(
      TABLES.map((table) => database.select(`SELECT * FROM ${table}`)),
    );
    expect(JSON.stringify(rows)).not.toContain('Ab1');
    const [read] = await readTopicRecords(database);
    expect(read).toMatchObject({
      label: '[REDACTED]',
      title: 'x [REDACTED]',
      files: [{ name: 'x [REDACTED]', pages: [{ number: 1, text: 'a\n[REDACTED]' }] }],
      map: { sources: [{ name: 'x [REDACTED]' }] },
    });
    await deleteTopicFile(database, topic.id, secret);
    expect(await readTopicFiles(database, topic.id)).toEqual([]);
  });

  it('is hidden when an earlier version of the app has saved it', async () => {
    await save(sampleTopic());
    await database.execute('UPDATE course_topics SET title = ?', [secret]);
    await database.execute('UPDATE topic_files SET name = ?, pages = ?', [
      secret,
      JSON.stringify([{ number: 1, text: secret }]),
    ]);
    const read = [await readTopicRecords(database), await readTopics(database)];
    expect(JSON.stringify(read)).toContain('x [REDACTED]');
    expect(JSON.stringify(read)).not.toContain('Ab1');
  });
});
