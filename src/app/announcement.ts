import { topicCardId } from '../domain/cards/cards';
import { drawTask } from '../domain/exercises/task';
import { dueAt } from '../domain/fsrs/fsrs-state';
import { outlineOf } from '../domain/knowledge/outline';
import type { Subject } from '../domain/knowledge/subject';
import { parseQuickAdd } from '../domain/organizer/quick-add';
import { type ProgressByCard, progressOf } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { isOrganizerScreen, type Learning, type Notice, type ReadyState } from './app-state';
import { type ExerciseState, exerciseHints, exercisePosition } from './exercise-state';
import { hintText, masteryText, queuedText, verdictText } from './exercise-text';
import { coverPosition, isCovered, itemOf, visibleOutline } from './map-state';
import { messageText, readingText } from './organizer-text';
import { viewOrganizer } from './organizer-view';
import { formatWhen, momentOf } from './when';

export function announcementOf(state: ReadyState, locale: Locale, now: number): string {
  const { notice, screen, learning } = state;
  const parts = [notice?.type === 'reviewed' ? reviewedText(notice, locale, now) : ''];
  if (screen.name === 'review' && screen.queue.length > 0) {
    const { done, queue } = screen;
    parts.push(
      translate(locale, 'review.progress', { position: done + 1, total: done + queue.length }),
    );
  }
  if (screen.name === 'map' && learning !== null) parts.push(...coverTexts(learning, locale));
  if (screen.name === 'exercise' && screen.exercise !== null && learning !== null) {
    const progress = progressOf(state.session.saved.progress, learning.subject.id);
    parts.push(...exerciseTexts(screen.exercise, learning.subject, progress, locale, now));
  }
  if (isOrganizerScreen(screen)) parts.push(organizerText(state, locale, now));
  return parts.filter((part) => part !== '').join(' ');
}

function organizerText(
  { screen, organizer: { text, message }, session: { saved } }: ReadyState,
  locale: Locale,
  now: number,
): string {
  const { subjects } = saved;
  const moment = momentOf(now);
  const reading = parseQuickAdd(text, subjects, moment);
  // The calendar has no field, so there is nothing to read back.
  if (reading.ok && screen.name !== 'calendar')
    return readingText(reading.draft, subjects, moment.date, locale);
  if (message === null) return '';
  return messageText(message, viewOrganizer(saved, now).plan, subjects, locale);
}

export function reviewedText(
  { name, progress }: Extract<Notice, { type: 'reviewed' }>,
  locale: Locale,
  now: number,
): string {
  return translate(locale, 'notice.reviewed', {
    name: name[locale],
    when: formatWhen(locale, dueAt(progress.fsrs), now),
  });
}

function exerciseTexts(
  state: ExerciseState,
  subject: Subject,
  progress: ProgressByCard,
  locale: Locale,
  now: number,
): string[] {
  const { exercise, variant, attempt, hintsShown } = state;
  const hints = exerciseHints(state, subject);
  const hint = hints[hintsShown - 1];
  const task = drawTask(exercise, variant);
  if (task !== null && hint !== undefined && hintsShown > (attempt?.hintsUsed ?? 0)) {
    const { text, formulas } = hintText(hint, task, locale);
    const position = { shown: hintsShown, total: hints.length };
    return [translate(locale, 'exercise.hint', position), text, ...formulas];
  }
  if (attempt === null) {
    return [
      translate(locale, 'exercise.position', { ...exercisePosition(state, subject) }),
      exercise.title[locale],
      translate(locale, 'exercise.variant', { variant }),
    ];
  }
  const topic = progress.get(topicCardId(exercise.topicId));
  const card = attempt.outcome === 'correct' ? undefined : progress.get(attempt.cardId ?? '');
  return [
    verdictText(attempt.outcome, state.isSolutionShown, locale),
    topic === undefined ? '' : masteryText(topic, locale),
    card === undefined ? '' : queuedText(card, locale, now),
  ];
}

function coverTexts({ subject, map }: Learning, locale: Locale): string[] {
  if (map.cover === null) return [translate(locale, 'cover.off')];
  if (map.cover.step === 'done') return [translate(locale, 'cover.doneTitle')];
  const visible = visibleOutline(outlineOf(subject), map);
  const started = map.cover.open.size === 0 ? [translate(locale, 'cover.on')] : [];
  const position = coverPosition(visible, map.selectedId);
  if (position !== null && isCovered(map, visible, map.selectedId)) {
    return [...started, translate(locale, 'cover.position', { ...position })];
  }
  return [...started, itemOf(visible, map.selectedId)?.node.label[locale] ?? ''];
}
