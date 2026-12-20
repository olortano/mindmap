import { outlineOf } from './outline';
import type { GlossaryTerm, MindMapNode, Subject } from './subject';

export type SearchHit =
  | { readonly kind: 'node'; readonly node: MindMapNode }
  | { readonly kind: 'term'; readonly term: GlossaryTerm };

/**
 * Finds nodes by label and terms by term and definition, ignoring case and accents. Every word of
 * the query has to match. Names that start with the query come first, then names with a word that
 * starts with it, then the rest.
 */
export function searchSubject(
  subject: Subject,
  query: string,
  locale: 'pl' | 'en',
): readonly SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const phrase = words.join(' ');
  const candidates: { hit: SearchHit; name: string; text: string }[] = [
    ...outlineOf(subject).map(({ node }) => {
      const name = fold(node.label[locale]);
      return { hit: { kind: 'node' as const, node }, name, text: name };
    }),
    ...subject.glossary.map((term) => {
      const name = fold(term.term[locale]);
      const text = `${name} ${fold(term.definition[locale])}`;
      return { hit: { kind: 'term' as const, term }, name, text };
    }),
  ];
  return candidates
    .filter(({ text }) => words.every((word) => text.includes(word)))
    .map(({ hit, name }) => ({ hit, rank: rankOf(name, phrase) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ hit }) => hit);
}

function rankOf(name: string, phrase: string): number {
  if (name.startsWith(phrase)) return 0;
  return spaced(` ${name}`).includes(spaced(` ${phrase}`)) ? 1 : 2;
}

function spaced(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, ' ');
}

/** Compatibility decomposition also turns H₀ into h0. It leaves ł alone, so that one is mapped here. */
function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ł', 'l');
}
