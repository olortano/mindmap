import { expect, it } from 'vitest';
import { ApiKeySecret } from './api-key-secret';

const secret = new ApiKeySecret('sk-live-123');

it('redacts the key when converted to text or JSON', () => {
  expect(secret.toString()).toBe('[REDACTED]');
  expect(secret.toJSON()).toBe('[REDACTED]');
  expect(`${secret}`).toBe('[REDACTED]');
  expect(JSON.stringify({ secret })).toBe('{"secret":"[REDACTED]"}');
});

it('keeps the key out of copies and property listings', () => {
  expect(JSON.stringify({ ...secret })).toBe('{}');
  expect(Object.getOwnPropertyNames(secret)).toEqual([]);
});

it('gives the key back only when asked for it by name', () => {
  expect(secret.revealApiKey()).toBe('sk-live-123');
});
