import { describe, expect, it } from 'vitest';
import { drawTask, hintsOf, type Task } from '../domain/exercises/task';
import { exerciseWith } from '../testing/sample-subject';
import { acceptedText, hintText, promptText, solutionTexts } from './exercise-text';

function taskOf(...input: Parameters<typeof exerciseWith>): Task {
  const exercise = exerciseWith(...input);
  const prompt = { pl: 'Popyt: {{a}}', en: 'Demand: {{a}}' };
  const task = drawTask({ ...exercise, prompt }, 1);
  if (task === null) throw new Error('expected a task');
  return task;
}

const price = taskOf('(a + c) / (b + d)', { a: 120.5, b: 3, c: 14.5, d: 4 });

it('writes the numbers of the prompt in the language of the reader', () => {
  expect(promptText(price, 'pl')).toBe('Popyt: 120,5');
  expect(promptText(price, 'en')).toBe('Demand: 120.5');
});

describe('the solution', () => {
  it('goes step by step to a result with its unit, and marks rounding', () => {
    expect(solutionTexts(price, 'pl')).toEqual([
      'Krok 1: (120,5 + 14,5) / (3 + 4)',
      'Krok 2: = 135 / 7',
      'Krok 3: ≈ 19,2857 PLN',
    ]);
    // 1% of 19.2857… is 0.192857…
    expect(acceptedText(price, 'pl')).toBe('Zaliczamy wynik od 19,0929 do 19,4786 PLN.');
    expect(acceptedText(price, 'en')).toBe('Accepted results: from 19.0929 to 19.4786 PLN.');
  });

  it('leaves out the unit of a plain number and uses a true minus sign', () => {
    const task = taskOf('min(a, b) - 1', { a: -0.5, b: 2 }, { unit: '1' });
    expect(solutionTexts(task, 'pl')).toEqual([
      'Krok 1: min(−0,5; 2) − 1',
      'Krok 2: = −0,5 − 1',
      'Krok 3: = −1,5',
    ]);
    expect(solutionTexts(task, 'en')[0]).toBe('Step 1: min(−0.5, 2) − 1');
  });
});

it('explains the letters of the formula, then puts the numbers in', () => {
  const summary = { pl: 'Cena zrównuje popyt i podaż.', en: 'The price clears the market.' };
  const [formula, numbers] = hintsOf(null).map((hint) => hintText(hint, price, 'pl'));
  expect(hintText({ kind: 'idea', summary }, price, 'pl')).toEqual({
    text: 'Cena zrównuje popyt i podaż.',
    formulas: [],
  });
  expect(formula?.formulas).toEqual(['(a + c) / (b + d)', 'a = 120,5; b = 3; c = 14,5; d = 4']);
  expect(numbers?.formulas).toEqual(['(120,5 + 14,5) / (3 + 4)']);
});
