import type { AiEnvironment } from '../ai/ask-model';
import { keyAccountOf, type ProviderSettings } from '../domain/tutor/provider';

/**
 * A key without a known prefix passes `redactApiKeys`, so the text is compared with the saved key
 * itself. Null when the text may go on.
 */
export async function keyIn(
  settings: ProviderSettings,
  text: string,
  readKey: AiEnvironment['readKey'],
): Promise<'pasted-key' | 'keychain' | null> {
  const account = keyAccountOf(settings);
  if (account === null || text.trim() === '') return null;
  try {
    const secret = await readKey(account);
    return secret?.isIn(text) ? 'pasted-key' : null;
  } catch {
    return 'keychain';
  }
}
