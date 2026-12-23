import { copyKnownFields, decode, describeProblems } from '../domain/decoding/decoder';
import { parseJson } from '../domain/decoding/json';
import { checkStudySet } from '../domain/kb-intake/check-study-set';
import { studySet } from '../domain/kb-intake/decode-study-set';
import type { StudySet } from '../domain/kb-intake/study-set';
import { withoutApiKeys } from '../domain/redaction/redact-api-keys';
import type { LocalDatabase } from './database';

interface SubjectRow {
  readonly id: string;
  readonly content: string;
  readonly applied_at: number;
}

interface PartRow {
  readonly subject_id: string;
  readonly content: string;
}

interface FlashcardRow {
  readonly subject_id: string;
  readonly id: string;
  readonly topic_id: string;
  readonly question_pl: string;
  readonly question_en: string;
  readonly answer_pl: string;
  readonly answer_en: string;
  readonly source_ref: string;
}

const APPLY = 'INSERT INTO applied_study_sets (subject, flashcards, applied_at)';

export async function readStudySets(database: LocalDatabase): Promise<readonly StudySet[]> {
  const partsOf = (table: 'kb_topics' | 'kb_terms' | 'kb_exercises') =>
    database.select<PartRow[]>(
      `SELECT subject_id, content FROM ${table} ORDER BY subject_id, position`,
    );
  const subjects = await database.select<SubjectRow[]>('SELECT * FROM kb_subjects ORDER BY id');
  const topics = await partsOf('kb_topics');
  const terms = await partsOf('kb_terms');
  const exercises = await partsOf('kb_exercises');
  const flashcards = await database.select<FlashcardRow[]>(
    'SELECT * FROM kb_flashcards ORDER BY subject_id, position',
  );
  return subjects.map(({ id, content, applied_at }) => {
    const contentsOf = (rows: readonly PartRow[]) =>
      rows.filter(({ subject_id }) => subject_id === id).map((row) => parseJson(row.content));
    const stored = decode(studySet, {
      subject: {
        ...Object(parseJson(content)),
        topics: contentsOf(topics),
        glossary: contentsOf(terms),
        exercises: contentsOf(exercises),
      },
      flashcards: flashcards.filter(({ subject_id }) => subject_id === id).map(toFlashcard),
      appliedAt: applied_at,
    });
    if (stored.ok) return stored.value;
    throw new RangeError(`SQLite holds a broken study set: ${describeStored(stored.problems)}`);
  });
}

/**
 * Replaces the set with the same subject. The progress on its cards stays. Throws when a gate finds
 * something, so nothing gets here that the student has not corrected.
 */
export async function saveStudySet(database: LocalDatabase, set: StudySet): Promise<void> {
  const { findings } = checkStudySet(withoutApiKeys(set));
  if (findings.length > 0) {
    const codes = [...new Set(findings.map(({ gate, code }) => `gate ${gate} ${code}`))];
    throw new RangeError(`A study set with mistakes cannot be saved: ${codes.join(', ')}`);
  }
  await database.execute(`${APPLY} VALUES (?, ?, ?)`, toValues(set));
}

export async function deleteStudySet(database: LocalDatabase, subjectId: string): Promise<void> {
  await database.execute('DELETE FROM kb_subjects WHERE id = ?', [subjectId]);
}

/** Of two sets with the same subject the one applied later wins. */
export async function importStudySet(database: LocalDatabase, set: StudySet): Promise<void> {
  await database.execute(
    `${APPLY} SELECT ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM kb_subjects WHERE id = ? AND applied_at >= ?)`,
    [...toValues(set), set.subject.id, set.appliedAt],
  );
}

function toValues(set: StudySet) {
  const { subject, flashcards, appliedAt } = copyKnownFields(studySet, set);
  return [JSON.stringify(subject), JSON.stringify(flashcards), appliedAt];
}

function toFlashcard(row: FlashcardRow) {
  return {
    id: row.id,
    topicId: row.topic_id,
    question: { pl: row.question_pl, en: row.question_en },
    answer: { pl: row.answer_pl, en: row.answer_en },
    sourceRef: parseJson(row.source_ref),
  };
}

/** The path of an unknown field quotes its name, which is a part of the content. */
export function describeStored(problems: Parameters<typeof describeProblems>[0]): string {
  return describeProblems(
    problems.map(({ path, code }) => ({ path: code === 'unknown-field' ? 'content' : path, code })),
  );
}
