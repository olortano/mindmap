import { mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import extracted from '../testing/extracted-documents.json';
import { extractDocument, extractDroppedDocument } from './extract-document';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([
  { extract: extractDocument, command: 'plugin:files|extract_document' },
  { extract: extractDroppedDocument, command: 'plugin:files|extract_dropped_document' },
])('$command', ({ extract, command }) => {
  it('asks the extractor for a document without naming a path', async () => {
    const calls: unknown[] = [];
    vi.stubGlobal('window', {});
    mockIPC((name, args) => {
      calls.push([name, args]);
      return extracted.pptx;
    });
    expect(await extract()).toEqual(extracted.pptx);
    expect(calls).toEqual([[command, {}]]);
  });

  it('passes on the reason of a refusal', async () => {
    vi.stubGlobal('window', {});
    mockIPC(() => Promise.reject({ code: 'too-large', limit: 50 }));
    await expect(extract()).rejects.toEqual({ code: 'too-large', limit: 50 });
  });
});
