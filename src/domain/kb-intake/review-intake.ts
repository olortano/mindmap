import { decode } from '../decoding/decoder';
import type { Unfinished } from '../kb-contrib/draft';
import type { Finding, FindingCode } from '../kb-contrib/finding';
import { jsonStrings } from '../kb-contrib/json';
import { subjectFolder } from '../kb-contrib/kb-file';
import { answer, parameters } from '../kb-contrib/schema';
import type { Exercise } from '../knowledge/subject';
import { checkStudySet } from './check-study-set';
import { studySet } from './decode-study-set';
import type { IntakeDraft, UnfinishedSet } from './intake-draft';
import { copiedPassages } from './own-words';
import type { StudySetContent } from './study-set';

export type IntakeTab = 'map' | 'flashcards' | 'glossary' | 'exercises';

export interface IntakePlace {
  /** `subject` is the title and the description of the whole set. */
  readonly tab: IntakeTab | 'subject';
  /** The id of the topic, flashcard, term or exercise. Null for the subject. */
  readonly itemId: string | null;
  /** The field of the item, such as `title.pl` or `parameters[0].min`. Empty for the whole item. */
  readonly field: string;
}

export interface IntakeProblem {
  readonly gate: Finding['gate'];
  readonly code: FindingCode | 'copied';
  /** The copied words, or the detail of the finding, where private data is masked. */
  readonly detail: string | null;
  /** Null when no single item is wrong. */
  readonly place: IntakePlace | null;
}

export type IntakeGateStatus =
  /** There is no draft, or the formulas wait until their exercises are complete. */
  | 'pending'
  | 'passed'
  /** Without exercises there is no formula to try. Counts as passed. */
  | 'not-required'
  /** Something is still blank. */
  | 'incomplete'
  | 'blocked';

export interface IntakeGate {
  readonly gate: Finding['gate'];
  readonly status: IntakeGateStatus;
  readonly problems: readonly IntakeProblem[];
}

export interface IntakeReview {
  readonly gates: readonly IntakeGate[];
  /** What can be applied, exported or sent. Null while anything is wrong. */
  readonly ready: StudySetContent | null;
}

const GATES = [1, 2, 3, 4] as const;

export function reviewIntake(draft: IntakeDraft | null): IntakeReview {
  if (draft === null) {
    return { gates: GATES.map((gate) => ({ gate, status: 'pending', problems: [] })), ready: null };
  }
  const { content } = draft;
  const isBlank = blankPlaces(content);
  const { findings } = checkStudySet(content);
  const problems = withoutRepeats([
    ...findings.map(({ gate, file, path, code, detail }) => {
      const place = placeInFile(file, path, content);
      return { gate, code: isBlank(place) ? 'blank' : code, detail, place };
    }),
    ...copiedIn(draft),
  ]);
  const ready = problems.length === 0 ? finished(content) : null;
  if (problems.length === 0 && ready === null) {
    // Half of a character is the one thing that only the storage refuses.
    problems.push({ gate: 4, code: 'not-utf8', detail: null, place: null });
  }
  const isWaiting = problems.some(
    ({ gate, code, place }) => gate === 1 && code !== 'copied' && place?.tab === 'exercises',
  );
  return {
    gates: GATES.map((gate): IntakeGate => {
      const own = problems.filter((problem) => problem.gate === gate);
      if (gate !== 2 || own.length > 0) return { gate, status: statusOf(own), problems: own };
      if (content.subject.exercises.length === 0) {
        return { gate, status: 'not-required', problems: [] };
      }
      return { gate, status: isWaiting ? 'pending' : 'passed', problems: [] };
    }),
    ready,
  };
}

/** For the preview of a formula. Null until the numbers are complete. The texts may be blank. */
export function runnableExercise(exercise: Unfinished<Exercise>): Exercise | null {
  const numbers = parameters.safeParse(exercise.parameters);
  const solution = answer.safeParse(exercise.answer);
  return numbers.success && solution.success
    ? { ...exercise, parameters: numbers.data, answer: solution.data }
    : null;
}

function finished(content: UnfinishedSet): StudySetContent | null {
  const result = decode(studySet, { ...content, appliedAt: 0 });
  if (!result.ok) return null;
  const { subject, flashcards } = result.value;
  return { subject, flashcards };
}

const NOT_WRITTEN: ReadonlySet<IntakeProblem['code']> = new Set(['missing', 'blank', 'empty-list']);

function statusOf(problems: readonly IntakeProblem[]): IntakeGateStatus {
  if (problems.length === 0) return 'passed';
  return problems.every(({ code }) => NOT_WRITTEN.has(code)) ? 'incomplete' : 'blocked';
}

/** The gates call an empty name or source badly written. To the student it is not written yet. */
function blankPlaces(content: UnfinishedSet): (place: IntakePlace | null) => boolean {
  const blank = new Set(
    jsonStrings(content)
      .filter(({ text }) => text.trim() === '')
      .map(({ path }) => JSON.stringify(placeInSet(withoutSubject(path), content))),
  );
  return (place) => place !== null && blank.has(JSON.stringify(place));
}

function withoutSubject(path: string): string {
  return path.replace(/^subject\./, '');
}

/** One field can fill two places: a title is also the label of a node in the map. */
function withoutRepeats(problems: readonly IntakeProblem[]): IntakeProblem[] {
  return [...new Map(problems.map((problem) => [JSON.stringify(problem), problem])).values()];
}

function copiedIn({ content, copied }: IntakeDraft): readonly IntakeProblem[] {
  const texts = jsonStrings(content);
  return copied.flatMap((passage) =>
    copiedPassages(passage, texts).map(({ path, text }) => ({
      gate: 1 as const,
      code: 'copied' as const,
      detail: text,
      place: placeInSet(withoutSubject(path), content),
    })),
  );
}

/** The files come from `subjectFiles`, and those of the flashcards from `checkStudySet`. */
function placeInFile(file: string, path: string, content: UnfinishedSet): IntakePlace | null {
  const [folder = '', name = ''] = file.replace(subjectFolder(content.subject.id), '').split('/');
  const itemId = name.replace(/\.json$/, '');
  switch (folder) {
    case 'topics':
      return { tab: 'map', itemId, field: path };
    case 'exercises':
    case 'flashcards':
      return { tab: folder, itemId, field: path };
    case 'glossary.json':
      return path === '' ? null : placeInSet(path.replace(/^terms/, 'glossary'), content);
    default:
      return placeInSet(path, content);
  }
}

function placeInSet(path: string, { subject, flashcards }: UnfinishedSet): IntakePlace | null {
  const [, list, index = '', field = ''] =
    /^(topics|glossary|exercises|flashcards|mindMap\.nodes)\[(\d+)\]\.?(.*)$/.exec(path) ?? [];
  const placeIn = (tab: IntakeTab, items: readonly { readonly id: string }[]) => {
    const item = items[Number(index)];
    return item === undefined ? null : { tab, itemId: item.id, field };
  };
  switch (list) {
    case 'topics':
      return placeIn('map', subject.topics);
    case 'glossary':
      return placeIn('glossary', subject.glossary);
    case 'exercises':
      return placeIn('exercises', subject.exercises);
    case 'flashcards':
      return placeIn('flashcards', flashcards);
    case 'mindMap.nodes': {
      const topicId = subject.mindMap.nodes[Number(index)]?.topicId;
      const shown = field.replace(/^label\b/, 'title');
      return topicId === undefined
        ? { tab: 'subject', itemId: null, field: shown }
        : { tab: 'map', itemId: topicId, field: shown };
    }
    default:
      return { tab: 'subject', itemId: null, field: path };
  }
}
