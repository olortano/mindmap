import type { KbDraft, KbDraftContent } from '../domain/kb-contrib/draft';

const KINDS = [
  { kind: 'topic', one: 'topic', many: 'topics' },
  { kind: 'term', one: 'glossary term', many: 'glossary terms' },
  { kind: 'exercise', one: 'exercise', many: 'exercises' },
] as const satisfies readonly { kind: KbDraftContent['kind']; one: string; many: string }[];

/** Written from ids and counts only: whatever else the student wrote belongs in the files. */
export function describeContribution(subjectId: string, drafts: readonly KbDraft[]) {
  const groups = KINDS.map(({ kind, one, many }) => {
    const ids = drafts.flatMap(({ content }) => (content.kind === kind ? [idOf(content)] : []));
    return { ids, one, name: ids.length === 1 ? one : many };
  }).filter(({ ids }) => ids.length > 0);
  const counts = groups.map(({ ids, name }) => `${ids.length} ${name}`);
  const last = counts.pop() ?? '';
  const added = counts.length === 0 ? last : `${counts.join(', ')} and ${last}`;
  return {
    title: `feat(kb): add ${added} to ${subjectId}`,
    body: [
      `Adds ${added} to \`${subjectId}\`.`,
      groups.flatMap(({ ids, one }) => ids.map((id) => `- ${one} \`${id}\``)).join('\n'),
      'Sent from the mindmap app. All four gates passed there before sending: schema and references, formulas, personal data, text only.',
      'The content is contributed under CC-BY-SA-4.0, the license of this knowledge base.',
    ].join('\n\n'),
  };
}

function idOf(content: KbDraftContent): string {
  if (content.kind === 'topic') return content.topic.id;
  return content.kind === 'term' ? content.term.id : content.exercise.id;
}
