import type { ReactNode } from 'react';

export function Alert({ children }: { readonly children: ReactNode }) {
  return (
    <div role="alert" className="alert">
      <span aria-hidden="true">⚠</span>
      <p>{children}</p>
    </div>
  );
}
