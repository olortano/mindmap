import { z } from 'zod';
import { type Contribution, subjectFiles } from '../kb-contrib/contribution';
import type { Unfinished } from '../kb-contrib/draft';
import type { Finding } from '../kb-contrib/finding';
import { checkKbFiles, masked } from '../kb-contrib/gates';
import { formatKbJson, KB_SCHEMA_VERSION, type KbFile } from '../kb-contrib/kb-file';
import { checkPrivacy } from '../kb-contrib/privacy-gate';
import { localized, schemaVersion, slug, sourceRef } from '../kb-contrib/schema';
import { load } from '../kb-contrib/schema-gate';
import { checkTextOnly } from '../kb-contrib/text-only-gate';
import type { Flashcard, StudySetContent } from './study-set';

const flashcardSchema = z.strictObject({
  schemaVersion,
  id: slug,
  topicId: slug,
  question: localized,
  answer: localized,
  sourceRef,
});

export interface GateResult {
  readonly gate: Finding['gate'];
  /** Without exercises there is no formula to try, and that is not a mistake. */
  readonly status: 'passed' | 'failed' | 'not-required';
}

export interface StudySetCheck {
  readonly findings: readonly Finding[];
  readonly gates: readonly GateResult[];
}

/** Runs the gates of mindmap-kb over the subject, and the same rules over the flashcards. */
export function checkStudySet({ subject, flashcards }: Unfinished<StudySetContent>): StudySetCheck {
  const findings = [
    ...checkKbFiles(subjectFiles(subject)),
    ...checkFlashcards(subject, flashcards),
  ];
  const gates = ([1, 2, 3, 4] as const).map((gate): GateResult => {
    if (gate === 2 && subject.exercises.length === 0) return { gate, status: 'not-required' };
    const isFailed = findings.some((finding) => finding.gate === gate);
    return { gate, status: isFailed ? 'failed' : 'passed' };
  });
  return { findings, gates };
}

/** The files for mindmap-kb. It has no flashcards, so they stay on this device. */
export function studySetContribution({ subject }: Pick<StudySetContent, 'subject'>): Contribution {
  const files = subjectFiles(subject);
  const findings = checkKbFiles(files);
  return findings.length === 0 ? { ok: true, files } : { ok: false, findings };
}

function checkFlashcards(
  { topics }: Unfinished<StudySetContent>['subject'],
  flashcards: readonly Flashcard[],
): readonly Finding[] {
  const topicIds = new Set(topics.map(({ id }) => id));
  const seen = new Set<string>();
  const schemaFindings: Finding[] = [];
  const files = flashcards.map((flashcard): KbFile => {
    const { id, topicId } = flashcard;
    const file = {
      path: `flashcards/${id}.json`,
      text: formatKbJson({ schemaVersion: KB_SCHEMA_VERSION, ...flashcard }),
    };
    const report = (path: string, code: Finding['code'], detail: string | null = null) => {
      schemaFindings.push({ gate: 1, file: file.path, path, code, detail });
    };
    load(flashcardSchema, file, id, (_, ...problem) => report(...problem));
    if (!topicIds.has(topicId)) report('topicId', 'unknown-reference', topicId);
    if (seen.has(id)) report('id', 'duplicate', id);
    seen.add(id);
    return file;
  });
  return masked([...schemaFindings, ...checkPrivacy(files), ...checkTextOnly(files)]);
}
