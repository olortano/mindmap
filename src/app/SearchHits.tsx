import type { SearchHit } from '../domain/knowledge/search';
import { type Locale, translate } from '../i18n/translate';

interface SearchHitsProps {
  readonly locale: Locale;
  readonly hits: readonly SearchHit[];
  readonly selectedId: string;
  readonly parentLabel: (nodeId: string) => string | null;
  readonly onChoose: (hit: SearchHit) => void;
}

export function SearchHits({ locale, hits, selectedId, parentLabel, onChoose }: SearchHitsProps) {
  if (hits.length === 0) {
    return (
      <p role="status" className="no-hits">
        {translate(locale, 'search.nothing')}
      </p>
    );
  }
  return (
    <ul className="hits" aria-label={translate(locale, 'search.results')}>
      {hits.map((hit) =>
        hit.kind === 'node' ? (
          <li key={`node ${hit.node.id}`}>
            <button
              type="button"
              className="hit"
              data-hit-node={hit.node.id}
              aria-current={hit.node.id === selectedId ? 'true' : undefined}
              onClick={() => onChoose(hit)}
            >
              {hit.node.label[locale]}
              <span className="hit-place">
                {parentLabel(hit.node.id) ?? translate(locale, 'search.subject')}
              </span>
            </button>
          </li>
        ) : (
          <li key={`term ${hit.term.id}`}>
            <button
              type="button"
              className="hit"
              data-hit-term={hit.term.id}
              onClick={() => onChoose(hit)}
            >
              {hit.term.term[locale]}
              <span className="hit-place">{translate(locale, 'search.term')}</span>
            </button>
          </li>
        ),
      )}
    </ul>
  );
}
