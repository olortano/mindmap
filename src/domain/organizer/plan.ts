import { type CivilDate, daysBetween, type Moment } from '../calendar/civil-date';
import { topicCardId } from '../cards/cards';
import type { Subject, Topic } from '../knowledge/subject';
import {
  type CardProgress,
  knowledgeState,
  masteryAfter,
  progressOf,
} from '../progress/card-progress';
import { entryTaskId, type OrganizerEntry, type StudyCheck, topicTaskId } from './entry';
import { priorityOf, type Risk, riskOf } from './risk';

export interface Assessment {
  readonly entry: OrganizerEntry;
  /** Null when the entry names no subject in the app. */
  readonly subject: Subject | null;
  /** In calendar days. Negative after the day. */
  readonly daysLeft: number;
  /** Mean over the topics of the subject, 0 for one never reviewed. Null without a subject. */
  readonly mastery: number | null;
  /** Null once it is completed or its moment has passed. */
  readonly risk: Risk | null;
}

export const TASKS_PER_DAY = 3;
export const MINUTES_PER_TASK = 15;

const NEED_WITHOUT_SUBJECT = 0.5;

export interface StudyTask {
  readonly id: string;
  /** The entry that gives this task its priority. */
  readonly assessment: Assessment;
  /** Null when the entry has no subject in the app. */
  readonly topic: Topic | null;
  /** `learn` a topic never reviewed, `recall` one reviewed before, `prepare` without a subject. */
  readonly activity: 'learn' | 'recall' | 'prepare';
  readonly reason: 'urgent' | 'weak' | 'planned';
  readonly priority: number;
  readonly isDone: boolean;
}

export interface Outlook {
  readonly assessment: Assessment;
  readonly mastery: number;
  readonly risk: Risk;
}

/** Sorted by date, then time with an entry without an hour last, then id. */
export function assessmentsOf(
  entries: readonly OrganizerEntry[],
  subjects: readonly Subject[],
  progress: readonly CardProgress[],
  now: Moment,
): readonly Assessment[] {
  const subjectsById = new Map(subjects.map((subject) => [subject.id, subject]));
  return [...entries].sort(compareEntries).map((entry) => {
    const subject = subjectsById.get(entry.subjectId ?? '') ?? null;
    const mastery = subject && meanMastery(subject, reviewedMasteryByTopic(subject, progress));
    const daysLeft = daysBetween(now.date, entry.date);
    const need = mastery === null ? NEED_WITHOUT_SUBJECT : 1 - mastery;
    const risk = isOver(entry, now) ? null : riskOf({ daysLeft, need });
    return { entry, subject, daysLeft, mastery, risk };
  });
}

/** The tasks that matter most today. Those ticked today come last. */
export function planDay(
  assessments: readonly Assessment[],
  progress: readonly CardProgress[],
  checks: readonly StudyCheck[],
  today: CivilDate,
): readonly StudyTask[] {
  const doneIds = new Set(checks.filter(({ day }) => day === today).map(({ taskId }) => taskId));
  const ranked = assessments
    .filter(({ risk }) => risk !== null)
    .flatMap((assessment) => candidatesOf(assessment, progress, doneIds))
    .sort(compareCandidates)
    .map(({ task }) => task);
  const seen = new Set<string>();
  const tasks = ranked.filter(({ id }) => !seen.has(id) && seen.add(id));
  const done = tasks.filter(({ isDone }) => isDone).slice(0, TASKS_PER_DAY);
  const open = tasks.filter(({ isDone }) => !isDone).slice(0, TASKS_PER_DAY - done.length);
  return [...open, ...done];
}

/**
 * What the first matched assessment of the plan looks like once each of its open tasks got one `good`
 * review. Null when no open task has a topic.
 */
export function outlookOf(
  plan: readonly StudyTask[],
  progress: readonly CardProgress[],
): Outlook | null {
  const open = plan.filter(({ topic, isDone }) => topic !== null && !isDone);
  const assessment = open[0]?.assessment;
  const subject = assessment?.subject;
  if (!assessment || !subject) return null;
  const masteries = new Map(reviewedMasteryByTopic(subject, progress));
  for (const { topic, assessment: source } of open) {
    if (topic === null || source.entry.id !== assessment.entry.id) continue;
    masteries.set(topic.id, masteryAfter(masteries.get(topic.id) ?? null, 'good'));
  }
  const mastery = meanMastery(subject, masteries);
  return {
    assessment,
    mastery,
    risk: riskOf({ daysLeft: assessment.daysLeft, need: 1 - mastery }),
  };
}

interface Candidate {
  readonly task: StudyTask;
  readonly position: number;
}

function candidatesOf(
  assessment: Assessment,
  progress: readonly CardProgress[],
  doneIds: ReadonlySet<string>,
): readonly Candidate[] {
  const { entry, subject } = assessment;
  if (subject === null) {
    const id = entryTaskId(entry.id);
    const rank = rankOf(assessment, NEED_WITHOUT_SUBJECT, null);
    const task = { id, assessment, topic: null, activity: 'prepare' as const, ...rank };
    return [{ task: { ...task, isDone: doneIds.has(id) }, position: 0 }];
  }
  const byCard = progressOf(progress, subject.id);
  return subject.topics.map((topic, position) => {
    const id = topicTaskId(subject.id, topic.id);
    const reviewed = byCard.get(topicCardId(topic.id)) ?? null;
    const activity = reviewed === null ? ('learn' as const) : ('recall' as const);
    const rank = rankOf(assessment, 1 - (reviewed?.mastery ?? 0), reviewed);
    return {
      task: { id, assessment, topic, activity, ...rank, isDone: doneIds.has(id) },
      position,
    };
  });
}

function rankOf(
  { entry, daysLeft }: Assessment,
  need: number,
  reviewed: CardProgress | null,
): Pick<StudyTask, 'priority' | 'reason'> {
  const priority = priorityOf({ daysLeft, weight: entry.weight, need });
  if (riskOf({ daysLeft, need }).tier === 'high') return { priority, reason: 'urgent' };
  return { priority, reason: knowledgeState(reviewed) === 'weak' ? 'weak' : 'planned' };
}

function compareCandidates(a: Candidate, b: Candidate): number {
  const [first, second] = [a.task.assessment.entry, b.task.assessment.entry];
  return (
    b.task.priority - a.task.priority ||
    compareMoments(first, second) ||
    a.position - b.position ||
    compareText(a.task.id, b.task.id) ||
    compareText(first.id, second.id)
  );
}

function compareEntries(a: OrganizerEntry, b: OrganizerEntry): number {
  return compareMoments(a, b) || compareText(a.id, b.id);
}

const AFTER_EVERY_TIME = '~';

function compareMoments(a: OrganizerEntry, b: OrganizerEntry): number {
  return (
    compareText(a.date, b.date) ||
    compareText(a.time ?? AFTER_EVERY_TIME, b.time ?? AFTER_EVERY_TIME)
  );
}

/** Not `localeCompare`, whose order depends on the language of the computer. */
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function isOver({ isCompleted, date, time }: OrganizerEntry, now: Moment): boolean {
  if (isCompleted || date < now.date) return true;
  return date === now.date && time !== null && time < now.time;
}

function reviewedMasteryByTopic(
  subject: Subject,
  progress: readonly CardProgress[],
): ReadonlyMap<string, number> {
  const byCard = progressOf(progress, subject.id);
  return new Map(
    subject.topics.flatMap(({ id }) => {
      const reviewed = byCard.get(topicCardId(id));
      return reviewed === undefined ? [] : [[id, reviewed.mastery] as const];
    }),
  );
}

function meanMastery({ topics }: Subject, masteries: ReadonlyMap<string, number>): number {
  const sum = topics.reduce((total, { id }) => total + (masteries.get(id) ?? 0), 0);
  return sum / Math.max(1, topics.length);
}
