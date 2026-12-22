import { daysBetween } from '../calendar/civil-date';
import { fold } from '../knowledge/fold';
import type { EntryDraft, OrganizerEntry } from './entry';

export interface Duplicate {
  /** `exact` has the same day, subject, kind and title. `similar` differs in one of them. */
  readonly match: 'exact' | 'similar';
  readonly of:
    | { readonly type: 'saved'; readonly entry: OrganizerEntry }
    /** An earlier draft of the same list. */
    | { readonly type: 'draft'; readonly index: number };
}

interface Candidate {
  readonly draft: EntryDraft;
  readonly title: string;
  readonly of: Duplicate['of'];
}

const MAX_DAYS_APART = 1;

/** One result for each draft, in their order. A draft repeats a saved entry or a draft before it. */
export function findDuplicates(
  drafts: readonly EntryDraft[],
  saved: readonly OrganizerEntry[],
): readonly (Duplicate | null)[] {
  // Saved entries come first in each group, so they win a tie.
  const bySubject = new Map<string | null, Candidate[]>();
  const groupOf = ({ subjectId }: EntryDraft) => {
    const group = bySubject.get(subjectId) ?? [];
    bySubject.set(subjectId, group);
    return group;
  };
  for (const entry of saved) {
    groupOf(entry).push({
      draft: entry,
      title: titleKeyOf(entry.note),
      of: { type: 'saved', entry },
    });
  }
  return drafts.map((draft, index) => {
    const own: Candidate = { draft, title: titleKeyOf(draft.note), of: { type: 'draft', index } };
    const group = groupOf(draft);
    const found = bestMatch(own, group);
    group.push(own);
    return found;
  });
}

function titleKeyOf(note: string): string {
  return fold(note)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function bestMatch(own: Candidate, group: readonly Candidate[]): Duplicate | null {
  let best: { readonly rank: number; readonly duplicate: Duplicate } | null = null;
  for (const other of group) {
    if (!isSameAssessment(own, other)) continue;
    const apart = Math.abs(daysBetween(own.draft.date, other.draft.date));
    if (apart > MAX_DAYS_APART) continue;
    const isExact = apart === 0 && own.title === other.title && own.draft.kind === other.draft.kind;
    const rank = (isExact ? 0 : 4) + (other.of.type === 'saved' ? 0 : 2) + apart;
    if (best === null || rank < best.rank) {
      best = { rank, duplicate: { match: isExact ? 'exact' : 'similar', of: other.of } };
    }
  }
  return best?.duplicate ?? null;
}

/** For two of the same subject. The caller checks that at most a day lies between them. */
function isSameAssessment({ draft, title }: Candidate, other: Candidate): boolean {
  const isSameKind = draft.kind === other.draft.kind;
  if (title === other.title) return title !== '' || isSameKind;
  const isOneUntitled = title === '' || other.title === '';
  return isOneUntitled && draft.subjectId !== null && isSameKind && draft.date === other.draft.date;
}
