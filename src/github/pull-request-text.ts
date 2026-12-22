import type { KbDraft, KbDraftContent } from '../domain/kb-contrib/draft';
import type { Subject } from '../domain/knowledge/subject';

const KINDS = [
  { kind: 'topic', one: 'topic', many: 'topics' },
  { kind: 'term', one: 'glossary term', many: 'glossary terms' },
  { kind: 'exercise', one: 'exercise', many: 'exercises' },
] as const satisfies readonly { kind: KbDraftContent['kind']; one: string; many: string }[];

type IdsByKind = Readonly<Record<KbDraftContent['kind'], readonly string[]>>;

// Written from ids and counts only: whatever else the student wrote belongs in the files.

export function describeContribution(subjectId: string, drafts: readonly KbDraft[]) {
  const idsOf = (kind: KbDraftContent['kind']) =>
    drafts.flatMap(({ content }) => (content.kind === kind ? [idOf(content)] : []));
  const { counts, list } = describe({
    topic: idsOf('topic'),
    term: idsOf('term'),
    exercise: idsOf('exercise'),
  });
  return {
    title: `feat(kb): add ${counts} to ${subjectId}`,
    body: bodyOf(`Adds ${counts} to \`${subjectId}\`.`, list),
  };
}

export function describeNewSubject({ id, topics, glossary, exercises }: Subject) {
  const ids = (items: readonly { readonly id: string }[]) => items.map((item) => item.id);
  const { counts, list } = describe({
    topic: ids(topics),
    term: ids(glossary),
    exercise: ids(exercises),
  });
  return {
    title: `feat(kb): add the subject ${id}`,
    body: bodyOf(`Adds the new subject \`${id}\` with ${counts}.`, list),
  };
}

function bodyOf(summary: string, list: string): string {
  return [
    summary,
    list,
    'Sent from the mindmap app. All four gates passed there before sending: schema and references, formulas, personal data, text only.',
    'The content is contributed under CC-BY-SA-4.0, the license of this knowledge base.',
  ].join('\n\n');
}

function describe(idsByKind: IdsByKind): { readonly counts: string; readonly list: string } {
  const groups = KINDS.map(({ kind, one, many }) => {
    const ids = idsByKind[kind];
    return { ids, one, name: ids.length === 1 ? one : many };
  }).filter(({ ids }) => ids.length > 0);
  const counts = groups.map(({ ids, name }) => `${ids.length} ${name}`);
  const last = counts.pop() ?? '';
  return {
    counts: counts.length === 0 ? last : `${counts.join(', ')} and ${last}`,
    list: groups.flatMap(({ ids, one }) => ids.map((id) => `- ${one} \`${id}\``)).join('\n'),
  };
}

function idOf(content: KbDraftContent): string {
  if (content.kind === 'topic') return content.topic.id;
  return content.kind === 'term' ? content.term.id : content.exercise.id;
}
