import { createContext, useContext } from 'react';

/** Whether shortcuts of one character are on. Controls show and announce those keys only then. */
export const SingleKeys = createContext(true);

export function KeyHint({ children }: { readonly children: string }) {
  return (
    <span aria-hidden="true">
      <kbd>{children}</kbd>
    </span>
  );
}

export function SingleKeyHint({ children }: { readonly children: string }) {
  return useContext(SingleKeys) && <KeyHint>{children}</KeyHint>;
}

/** The `aria-keyshortcuts` value for a key of one character. */
export function useSingleKeyShortcut(): (key: string) => string | undefined {
  const singleKeys = useContext(SingleKeys);
  return (key) => (singleKeys ? key : undefined);
}
