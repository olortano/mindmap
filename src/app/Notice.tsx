import type { ReactNode } from 'react';

/** Where a text goes, beside the control that sends it. */
export function Notice({
  kind,
  children,
}: {
  readonly kind: string;
  readonly children: ReactNode;
}) {
  return (
    <p className="intake-notice" data-notice={kind}>
      {kind === 'device' ? <LockGlyph /> : <CloudGlyph />}
      <span>{children}</span>
    </p>
  );
}

export function LockGlyph() {
  return (
    <svg className="intake-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

export function CloudGlyph() {
  return (
    <svg className="intake-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.7.8 2.7 2.7 0 0 1-.4 5.2z" />
    </svg>
  );
}
