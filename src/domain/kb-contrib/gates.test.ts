import { describe, expect, it } from 'vitest';
import { harmlessTexts, kbDefects, personalData, starterFiles } from '../../testing/kb-defects';
import { checkKbFiles } from './gates';

const NOTE = 'notes.md';
const checkText = (text: string) => checkKbFiles([...starterFiles, { path: NOTE, text }]);

it('accepts the starter knowledge base', () => {
  expect(starterFiles).toHaveLength(20);
  expect(checkKbFiles(starterFiles)).toEqual([]);
});

describe.each([1, 2, 3, 4] as const)('gate %i alone refuses', (gate) => {
  it.each(kbDefects.filter((defect) => defect.gate === gate))('$name', (defect) => {
    const findings = checkKbFiles(defect.change(starterFiles));
    expect(findings).toContainEqual(
      expect.objectContaining({ gate, code: defect.code, path: defect.path }),
    );
    expect(findings.filter((finding) => finding.gate !== gate)).toEqual([]);
  });
});

it('reports the problems of every gate at once', () => {
  const broken = kbDefects
    .filter(({ name }) => ['unknown topic', 'unused parameter', 'email', 'a.png'].includes(name))
    .reduce((files, { change }) => change(files), starterFiles);
  expect(checkKbFiles(broken).map(({ gate }) => gate)).toEqual([1, 2, 3, 4]);
});

it('reports one broken document once, and not again for everything that refers to it', () => {
  const files = starterFiles.map((file) =>
    /glossary|topics/.test(file.path) ? { ...file, text: '{' } : file,
  );
  expect(new Set(checkKbFiles(files).map(({ code }) => code))).toEqual(new Set(['not-json']));
});

describe('formulas', () => {
  const inputsOf = (name: string) => {
    const defect = kbDefects.find((candidate) => candidate.name === name);
    return checkKbFiles(defect?.change(starterFiles) ?? []).map(({ detail }) => detail);
  };

  it('names the first inputs that fail', () => {
    expect(inputsOf('zero only at min and max of two parameters')).toEqual(['a = 1, b = -1']);
    expect(inputsOf('zero at a decimal middle')).toEqual(['x = 0.3']);
    expect(inputsOf('zero only in a drawn value')).toEqual(['x = 1']);
  });

  it('names the parameter that is missing or unused', () => {
    expect(inputsOf('undeclared parameter')).toEqual(['g']);
    expect(inputsOf('unused parameter')).toEqual(['m2']);
  });
});

describe('personal data', () => {
  it.each(personalData)('finds the %s in %j and masks it', (code, text) => {
    const findings = checkText(text);
    expect(findings).toEqual([{ gate: 3, file: NOTE, path: '', code, detail: expect.any(String) }]);
    expect(findings[0]?.detail).not.toMatch(/testow|600.?100|example|0199/i);
  });

  it.each(harmlessTexts)('accepts %j', (text) => {
    expect(checkText(text)).toEqual([]);
  });

  it('is masked in the findings of the other gates too', () => {
    const files = [
      { path: 'subjects/x/subject.json', text: '{"jan@example.com": "sk-sentinel-4f9a1c7e00aa"}' },
    ];
    const findings = checkKbFiles(files);
    expect(findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['unknown-field', 'email', 'secret']),
    );
    expect(JSON.stringify(findings)).not.toMatch(/example\.com|sentinel/);
  });

  // Vitest fails a test that takes longer than 5 seconds.
  const size = 256 * 1024;
  it.each([
    ...['x', 'a.', 'dr ', 'prof. n. ', 'A. ', '0048 ', '(', 'wykładowca '].map(
      (unit) => [unit, unit.repeat(size / unit.length)] as const,
    ),
    ...['tel', 'dr', 'wykładowca', 'a@'].map((word) => [word, word + ' '.repeat(size)] as const),
  ])('does not stall on 256 KB of %j', (_, text) => {
    expect(() => checkText(text)).not.toThrow();
  });
});

it('accepts JSON of exactly 256 KB', () => {
  const text = `"${'x'.repeat(256 * 1024 - 2)}"`;
  expect(checkKbFiles([...starterFiles, { path: 'a.json', text }])).toEqual([]);
});
