import { describe, expect, it } from 'vitest';
import type { Problem } from '../decoding/decoder';
import { isOnDevice, keyAccountOf, type ProviderSettings, providerSettings } from './provider';

function decode(value: unknown): ProviderSettings | null {
  const problems: Problem[] = [];
  const settings = providerSettings(value, '', problems);
  return problems.length === 0 && settings !== undefined ? settings : null;
}

describe('providerSettings', () => {
  it.each([
    { provider: 'openai', model: 'gpt-5.1', baseUrl: null },
    { provider: 'openrouter', model: 'meta-llama/llama-3.3-70b:free', baseUrl: null },
    { provider: 'ollama', model: 'qwen3:8b', baseUrl: 'http://localhost:11434/v1' },
    { provider: 'lm-studio', model: 'local', baseUrl: 'http://127.0.0.1:1234/v1' },
    { provider: 'custom', model: 'm', baseUrl: 'https://llm.example.com/v1' },
    { provider: 'custom', model: 'm', baseUrl: 'http://localhost:8080/v1' },
  ])('accepts $provider at $baseUrl', (settings) => {
    expect(decode(settings)).toEqual(settings);
  });

  it.each([
    { provider: 'openai', model: 'm', baseUrl: 'https://example.com/v1' },
    { provider: 'ollama', model: 'm', baseUrl: null },
    { provider: 'ollama', model: 'm', baseUrl: 'https://example.com/v1' },
    { provider: 'custom', model: 'm', baseUrl: 'http://example.com/v1' },
    { provider: 'custom', model: 'm', baseUrl: 'http://localhost.example.com/v1' },
    { provider: 'custom', model: 'm', baseUrl: 'https://user:password@example.com/v1' },
    { provider: 'custom', model: 'm', baseUrl: 'https://example.com/v1?key=1' },
    { provider: 'custom', model: 'm', baseUrl: 'https://example.com/v1/' },
    { provider: 'custom', model: 'm', baseUrl: 'https://example.com/sk-sentinel0123456789abcdef' },
    { provider: 'openai', model: 'sk-sentinel0123456789abcdef', baseUrl: null },
    { provider: 'openai', model: '', baseUrl: null },
    { provider: 'unknown', model: 'm', baseUrl: null },
  ])('rejects $provider with model "$model" at $baseUrl', (settings) => {
    expect(decode(settings)).toBeNull();
  });
});

describe('keyAccountOf', () => {
  it('names one key per cloud provider and none for local apps', () => {
    expect(keyAccountOf({ provider: 'xai', model: 'grok', baseUrl: null })).toBe('xai');
    expect(
      keyAccountOf({ provider: 'ollama', model: 'm', baseUrl: 'http://localhost:11434/v1' }),
    ).toBeNull();
  });

  it('keeps the keys of different custom origins apart', () => {
    const accountAt = (baseUrl: string) =>
      keyAccountOf({ provider: 'custom', model: 'm', baseUrl });
    expect(accountAt('https://a.example.com/v1')).toBe(accountAt('https://a.example.com/v2'));
    expect(accountAt('https://a.example.com/v1')).not.toBe(accountAt('https://b.example.com/v1'));
    expect(accountAt('https://a.example.com/v1')).not.toBe(
      accountAt('https://a.example.com:8443/v1'),
    );
  });
});

describe('isOnDevice', () => {
  it.each([
    ['ollama', 'http://localhost:11434/v1', true],
    ['lm-studio', 'http://127.0.0.1:1234/v1', true],
    ['custom', 'http://localhost:8080/v1', true],
    ['custom', 'https://api.example.com/v1', false],
    ['custom', 'https://localhost.example.com/v1', false],
  ] as const)('of %s at %s is %s', (provider, baseUrl, expected) => {
    expect(isOnDevice({ provider, model: 'm', baseUrl })).toBe(expected);
  });

  it('is false for every cloud provider', () => {
    expect(isOnDevice({ provider: 'openai', model: 'm', baseUrl: null })).toBe(false);
  });
});
