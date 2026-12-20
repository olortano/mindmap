import type { KnowledgeState } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';

const GLYPHS = {
  untouched: '○',
  weak: '△',
  mastered: '●',
} satisfies Record<KnowledgeState, string>;

export function StateGlyph({ state }: { readonly state: KnowledgeState }) {
  return (
    <span aria-hidden="true" className="state-glyph">
      {GLYPHS[state]}
    </span>
  );
}

interface StateBadgeProps {
  readonly locale: Locale;
  readonly state: KnowledgeState;
}

export function StateBadge({ locale, state }: StateBadgeProps) {
  return (
    <span className="badge" data-knowledge-state={state}>
      <StateGlyph state={state} />
      {translate(locale, `knowledge.${state}`)}
    </span>
  );
}
