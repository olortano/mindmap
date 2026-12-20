import type { Outline } from '../domain/knowledge/outline';
import { type Locale, translate } from '../i18n/translate';
import { isCovered, type MapState, pathTo } from './map-state';

interface NodePathProps {
  readonly locale: Locale;
  readonly outline: Outline;
  readonly map: MapState;
}

export function NodePath({ locale, outline, map }: NodePathProps) {
  const path = pathTo(outline, map.selectedId);
  if (path.length === 0) return null;
  const names = path.map(({ node }) =>
    isCovered(map, outline, node.id) ? '?' : node.label[locale],
  );
  return (
    <p className="eyebrow">
      <span className="visually-hidden">{translate(locale, 'map.path')} </span>
      {names.join(' › ')}
    </p>
  );
}
