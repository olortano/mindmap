import { dueAt } from '../domain/fsrs/fsrs-state';
import { outlineOf } from '../domain/knowledge/outline';
import { type Locale, translate } from '../i18n/translate';
import type { Learning, Notice, ReadyState } from './app-state';
import { coverPosition, isCovered, itemOf, visibleOutline } from './map-state';
import { formatWhen } from './when';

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
  return parts.filter((part) => part !== '').join(' ');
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
