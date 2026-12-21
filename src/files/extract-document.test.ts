import { mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, it, vi } from 'vitest';
import extracted from '../testing/extracted-documents.json';
import { extractDocument } from './extract-document';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('asks the extractor for a document without naming a path', async () => {
  const calls: unknown[] = [];
  vi.stubGlobal('window', {});
  mockIPC((command, args) => {
    calls.push([command, args]);
    return extracted.pptx;
  });
  expect(await extractDocument()).toEqual(extracted.pptx);
  expect(calls).toEqual([['plugin:files|extract_document', {}]]);
});

it('passes on the reason of a refusal', async () => {
  vi.stubGlobal('window', {});
  mockIPC(() => Promise.reject({ code: 'too-large', limit: 50 }));
  await expect(extractDocument()).rejects.toEqual({ code: 'too-large', limit: 50 });
});
