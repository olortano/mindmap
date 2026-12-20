import { readFileSync } from 'node:fs';

type Catalog = Record<string, unknown>;

const read = (locale: string): Catalog =>
  JSON.parse(readFileSync(new URL(`../src/i18n/${locale}.json`, import.meta.url), 'utf8'));

const placeholders = (text: string): string =>
  [...new Set(text.match(/\{\{\w+\}\}/g))].sort().join(', ') || 'none';

function findProblems(en: Catalog, pl: Catalog): string[] {
  const problems: string[] = [];
  for (const key of new Set([...Object.keys(en), ...Object.keys(pl)])) {
    if (!(key in pl)) {
      problems.push(
        `Missing key "${key}" in pl.json. Fix: add its Polish text to src/i18n/pl.json.`,
      );
      continue;
    }
    if (!(key in en)) {
      problems.push(
        `Extra key "${key}" in pl.json. Fix: add its English text to src/i18n/en.json, which defines MessageKey, or delete the key from src/i18n/pl.json.`,
      );
      continue;
    }
    const english = en[key];
    const polish = pl[key];
    if (!isText(english) || !isText(polish)) {
      const file = isText(english) ? 'pl' : 'en';
      problems.push(
        `Empty or non-text value for "${key}" in ${file}.json. Fix: write the message in src/i18n/${file}.json, or delete the key from both files if nothing uses it.`,
      );
      continue;
    }
    if (placeholders(english) !== placeholders(polish)) {
      problems.push(
        `Placeholder mismatch for "${key}": en.json has ${placeholders(english)}, pl.json has ${placeholders(polish)}. Fix: use the same {{placeholders}} in both texts.`,
      );
    }
  }
  return problems;
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

const problems = findProblems(read('en'), read('pl'));
for (const problem of problems) {
  console.error(`i18n: ${problem}`);
}
if (problems.length > 0) {
  process.exitCode = 1;
} else {
  console.log('i18n: en.json and pl.json match');
}
