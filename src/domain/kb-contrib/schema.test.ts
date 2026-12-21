import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
});

// Zod tries `new Function` once per run, so this file must not import the schemas in any other way.
it('reads documents without turning text into code', async () => {
  const construct = vi.fn();
  vi.stubGlobal('Function', construct);
  const { exerciseSchema, glossarySchema, subjectSchema, topicSchema } = await import('./schema');
  for (const schema of [exerciseSchema, glossarySchema, subjectSchema, topicSchema]) {
    expect(schema.safeParse({}).success).toBe(false);
  }
  expect(construct).not.toHaveBeenCalled();
});
