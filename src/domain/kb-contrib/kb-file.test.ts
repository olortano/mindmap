import { expect, it } from 'vitest';
import { formatKbJson } from './kb-file';

const files = import.meta.glob<string>('../../kb/starter/**/*.json', {
  eager: true,
  query: '?raw',
  import: 'default',
});

it('writes every file of mindmap-kb exactly as it is there', () => {
  expect(Object.keys(files)).toHaveLength(20);
  for (const [path, text] of Object.entries(files)) {
    expect(formatKbJson(JSON.parse(text)), path).toBe(text);
  }
});
