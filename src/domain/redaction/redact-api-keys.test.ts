import { expect, it } from 'vitest';
import { redactApiKeys } from './redact-api-keys';

it.each([
  'sk-sentinel0123456789abcdef',
  'sk-proj-sentinel_0123456789-abcdef',
  'sk-ant-api03-sentinel-0123456789',
  'sk-or-v1-sentinel0123456789abcdef',
  'xai-sentinel0123456789abcdef',
  'AIzaSentinel0123456789_abcdefghijklmnop',
  'pplx-sentinel0123456789abcdef',
  'gsk_sentinel0123456789abcdef',
  'hf_sentinel0123456789abcdef',
  'gho_sentinel0123456789abcdefghijklmnopqr',
  'ghp_sentinel0123456789abcdefghijklmnopqr',
  'github_pat_11SENTINEL0123456789_abcdefghijkl',
])('replaces %s wherever it stands', (key) => {
  expect(redactApiKeys(`Mój klucz: "${key}", a tu ${key}`)).toBe(
    'Mój klucz: "[REDACTED]", a tu [REDACTED]',
  );
});

it('replaces a key behind a name', () => {
  expect(redactApiKeys('OPENAI_API_KEY_sk-sentinel0123456789abcdef')).toBe(
    'OPENAI_API_KEY_[REDACTED]',
  );
});

it.each([
  'sk-learn-linear-regression',
  'What is risk-neutral-probability-2?',
  'zysk-krancowy-w-roku-2026-i-potem',
  'sk-123',
  'Co to jest popyt?',
])('keeps "%s"', (text) => {
  expect(redactApiKeys(text)).toBe(text);
});

it('reads a long hostile text at once', () => {
  const text = 'sk-'.repeat(100_000);
  expect(redactApiKeys(text)).toBe(text);
}, 1000);
