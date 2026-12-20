import { dueAt } from '../fsrs/fsrs-state';
import { type Outline, outlineOf } from '../knowledge/outline';
import type { GlossaryTerm, MindMapNode, Subject, Topic } from '../knowledge/subject';
import {
  type KnowledgeState,
  knowledgeState,
  type ProgressByCard,
} from '../progress/card-progress';

/** One thing to recall and rate. The id is unique within a subject. */
export type Card =
  | { readonly kind: 'topic'; readonly id: string; readonly topic: Topic }
  | {
      readonly kind: 'node';
      readonly id: string;
      readonly node: MindMapNode;
      readonly parent: MindMapNode;
      /** All children of the parent in order, this node included. */
      readonly siblings: readonly MindMapNode[];
    }
  | { readonly kind: 'term'; readonly id: string; readonly term: GlossaryTerm };

export const NEW_CARDS_PER_SESSION = 10;

/** The cards of the mind map in outline order, one per topic, then those of the glossary. */
export function cardsOf(subject: Subject): readonly Card[] {
  const outline = outlineOf(subject);
  const nodes = new Map(outline.map(({ node }) => [node.id, node]));
  const topics = new Map(subject.topics.map((topic) => [topic.id, topic]));
  const children = new Map(outline.map(({ node, childIds }) => [node.id, childIds]));
  const cards = new Map<string, Card>();
  for (const { node, parentId } of outline) {
    const id = cardIdOfNode(node);
    if (id === null || cards.has(id)) continue;
    const topic = topics.get(node.topicId ?? '');
    const parent = nodes.get(parentId ?? '');
    if (topic !== undefined) {
      cards.set(id, { kind: 'topic', id, topic });
    } else if (parent !== undefined) {
      const siblings = (children.get(parent.id) ?? []).flatMap((child) => nodes.get(child) ?? []);
      cards.set(id, { kind: 'node', id, node, parent, siblings });
    }
  }
  const terms = subject.glossary.map((term) => ({
    kind: 'term' as const,
    id: termCardId(term.id),
    term,
  }));
  return [...cards.values(), ...terms];
}

/** Null only for a root without a topic. A node with a topic shares the card of the topic. */
export function cardIdOfNode({ id, parentId, topicId }: MindMapNode): string | null {
  if (topicId !== undefined) return topicCardId(topicId);
  return parentId === null ? null : `node:${id}`;
}

export function topicCardId(topicId: string): string {
  return `topic:${topicId}`;
}

export function termCardId(termId: string): string {
  return `term:${termId}`;
}

export function exerciseCardId(exerciseId: string): string {
  return `exercise:${exerciseId}`;
}

/** State of every node. A root without a card sums up the others. */
export function nodeStates(
  outline: Outline,
  progress: ProgressByCard,
): ReadonlyMap<string, KnowledgeState> {
  const rated = new Map<string, KnowledgeState>();
  for (const { node } of outline) {
    const cardId = cardIdOfNode(node);
    if (cardId !== null) rated.set(node.id, knowledgeState(progress.get(cardId) ?? null));
  }
  const summary = summarize([...rated.values()]);
  return new Map(outline.map(({ node }) => [node.id, rated.get(node.id) ?? summary]));
}

function summarize(states: readonly KnowledgeState[]): KnowledgeState {
  if (states.every((state) => state === 'untouched')) return 'untouched';
  return states.every((state) => state === 'mastered') ? 'mastered' : 'weak';
}

/** Due cards, the most overdue first, then a few that were never reviewed. */
export function reviewQueue(
  cards: readonly Card[],
  progress: ProgressByCard,
  now: number,
): readonly Card[] {
  const due: { card: Card; at: number }[] = [];
  const untouched: Card[] = [];
  for (const card of cards) {
    const reviewed = progress.get(card.id);
    if (reviewed === undefined) untouched.push(card);
    else if (dueAt(reviewed.fsrs) <= now) due.push({ card, at: dueAt(reviewed.fsrs) });
  }
  return [
    ...due.sort((a, b) => a.at - b.at).map(({ card }) => card),
    ...untouched.slice(0, NEW_CARDS_PER_SESSION),
  ];
}
