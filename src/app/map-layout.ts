import { useEffect, useState } from 'react';
import type { Outline } from '../domain/knowledge/outline';
import type { Locale } from '../i18n/translate';
import { layoutMindMap, type MapLayout } from '../layout/mind-map-layout';

export function useMapLayout(outline: Outline, locale: Locale): MapLayout | 'waiting' | 'failed' {
  const [result, setResult] = useState<{
    readonly outline: Outline;
    readonly locale: Locale;
    readonly layout: MapLayout | 'failed';
  } | null>(null);

  useEffect(() => {
    let active = true;
    const show = (layout: MapLayout | 'failed') => {
      if (active) setResult({ outline, locale, layout });
    };
    layoutMindMap(outline, locale).then(show, (error: unknown) => {
      console.error('Laying out the mind map failed', error);
      show('failed');
    });
    return () => {
      active = false;
    };
  }, [outline, locale]);

  const isCurrent = result?.outline === outline && result.locale === locale;
  return isCurrent ? result.layout : 'waiting';
}
