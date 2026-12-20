import { invoke } from '@tauri-apps/api/core';

/** Asks the user where to save `content`. Resolves to false when they cancel the dialog. */
export function saveTextFile(suggestedName: string, content: string): Promise<boolean> {
  return invoke<boolean>('plugin:files|save_text_file', { suggestedName, content });
}
