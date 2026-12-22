import { useEffect, useEffectEvent } from 'react';
import { extractDroppedDocument } from '../files/extract-document';

/** What the shell said about a dropped file, before anybody has read it. */
export type DroppedFile =
  { readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly error: unknown };

/** The only listener. A second one would take the files away from the first. */
export function useDroppedFile(isReady: boolean, onDrop: (file: DroppedFile) => void): void {
  const receive = useEffectEvent(onDrop);
  useEffect(() => {
    if (!isReady) return;
    let isListening = true;
    const listen = async () => {
      while (isListening) {
        let file: DroppedFile;
        try {
          file = { ok: true, data: await extractDroppedDocument() };
        } catch (error) {
          // Only the shell itself reports an error like this, and it would do so again at once.
          if (typeof error === 'string' || error instanceof Error) return;
          file = { ok: false, error };
        }
        // Null is not a closed dialog here: a newer call has taken over.
        if (!isListening || (file.ok && file.data === null)) return;
        receive(file);
      }
    };
    void listen();
    return () => {
      isListening = false;
    };
  }, [isReady]);
}
