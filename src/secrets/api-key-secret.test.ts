import { describe, expect, it, vi } from 'vitest';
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

describe('isIn', () => {
  const key = 'mm-local-test-7f3a9c2e1b5d';
  const custom = new ApiKeySecret(` ${key}\n`);

  it('finds the whole key, with or without text around it', () => {
    expect(custom.isIn(key)).toBe(true);
    expect(custom.isIn(`Co to jest mediana? ${key}`)).toBe(true);
  });

  it('finds a piece of 8 characters, but not of 7', () => {
    expect(custom.isIn(`a piece: ${key.slice(9, 17)} here`)).toBe(true);
    expect(custom.isIn(`a piece: ${key.slice(9, 16)} here`)).toBe(false);
  });

  it('finds a key broken by spaces or line breaks', () => {
    expect(custom.isIn(`${key.slice(0, 10)}\n${key.slice(10, 20)} ${key.slice(20)}`)).toBe(true);
    expect(custom.isIn(key.split('').join(' '))).toBe(true);
  });

  it('ignores dummy keys that are ordinary words', () => {
    for (const dummy of ['none', 'lm-studio', 'ollama-key1']) {
      expect(new ApiKeySecret(dummy).isIn(`The answer is ${dummy}.`)).toBe(false);
    }
  });

  it('does not see a key in unrelated text', () => {
    expect(custom.isIn('Why does a lower price raise the revenue? A local test.')).toBe(false);
    expect(custom.isIn('')).toBe(false);
  });

  it('answers with a boolean and prints nothing', () => {
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    expect(JSON.stringify([custom.isIn(key), custom.isIn('x')])).toBe('[true,false]');
    expect([...log.mock.calls, ...error.mock.calls]).toEqual([]);
    vi.restoreAllMocks();
  });
});
