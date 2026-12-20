import { describe, expect, it } from 'vitest';
import { exerciseWith, sampleSubject } from '../../testing/sample-subject';
import type { Exercise, ExerciseParameter } from '../knowledge/subject';
import { formatFormula } from './formula';
import { acceptedRange, drawTask, fillIn, hintsOf, solutionLines, type Task } from './task';

function draw(exercise: Exercise, variant = 1): Task {
  const task = drawTask(exercise, variant);
  if (task === null) throw new Error('expected a task');
  return task;
}

const withParameter = (parameter: Partial<ExerciseParameter>): Exercise => ({
  ...exerciseWith('x', {}),
  parameters: [{ name: 'x', type: 'float', min: 0, max: 1, step: 0.1, unit: '1', ...parameter }],
});

const drawnValues = (exercise: Exercise) =>
  new Set(Array.from({ length: 400 }, (_, index) => draw(exercise, index + 1).result));

describe('drawTask', () => {
  const [exercise] = sampleSubject().exercises;
  if (exercise === undefined) throw new Error('expected an exercise');

  it('always gives a variant the same numbers, and other variants and exercises others', () => {
    expect(draw(exercise, 3)).toEqual(draw(exercise, 3));
    const numbers = (id: string) =>
      Array.from({ length: 20 }, (_, index) => [...draw({ ...exercise, id }, index + 1).values]);
    expect(new Set(numbers('one').map(String)).size).toBeGreaterThan(10);
    expect(numbers('one')).not.toEqual(numbers('two'));
  });

  it('keeps the numbers of a variant between releases', () => {
    // Saved attempts only store the variant. The numbers come from a separate implementation.
    expect(Object.fromEntries(draw(exercise, 1).values)).toEqual({ s: 90, t: 1 });
    expect(Object.fromEntries(draw(exercise, 2).values)).toEqual({ s: 20, t: 1.2 });
  });

  it('draws every step from min to max and nothing else', () => {
    const tenths = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
    expect([...drawnValues(withParameter({}))].sort((a, b) => a - b)).toEqual(tenths);
    const offset = withParameter({ min: -5, max: 4, step: 3, type: 'int' });
    expect([...drawnValues(offset)].sort((a, b) => a - b)).toEqual([-5, -2, 1, 4]);
    expect(drawnValues(withParameter({ min: 1e-7, max: 3e-7, step: 1e-7 }))).toEqual(
      new Set([1e-7, 2e-7, 3e-7]),
    );
  });

  it('gives null for a formula that cannot be solved', () => {
    expect(drawTask(exerciseWith('1 / a', { a: 0 }), 1)).toBeNull();
    expect(drawTask(exerciseWith('a +', { a: 1 }), 1)).toBeNull();
    expect(drawTask(exerciseWith('a + b', { a: 1 }), 1)).toBeNull();
  });
});

it('fills in the numbers of a prompt and leaves unknown names alone', () => {
  const values = new Map([
    ['a', 1.5],
    ['b_2', 3],
  ]);
  const format = (value: number) => value.toFixed(1).replace('.', ',');
  expect(fillIn('{{a}} + {{b_2}} + {{a}} = {{c}}', values, format)).toBe('1,5 + 3,0 + 1,5 = {{c}}');
  expect(fillIn('{{constructor}}', values, format)).toBe('{{constructor}}');
});

it('hints at the idea, then the formula, then the numbers in it', () => {
  const [topic] = sampleSubject().topics;
  if (topic === undefined) throw new Error('expected a topic');
  expect(hintsOf(topic)).toEqual([
    { kind: 'idea', summary: topic.summary },
    { kind: 'formula' },
    { kind: 'substitution' },
  ]);
  expect(hintsOf(null).map(({ kind }) => kind)).toEqual(['formula', 'substitution']);
});

describe('solutionLines', () => {
  const linesOf = (exercise: Exercise) =>
    solutionLines(draw(exercise)).map(({ formula, isRounded }) => [
      formatFormula(formula, {
        number: (value) => String(+value.toPrecision(6)),
        argumentSeparator: ',',
      }),
      isRounded,
    ]);

  it('says which lines show a rounded number', () => {
    expect(linesOf(exerciseWith('(a + c) / (b + d)', { a: 120, b: 3, c: 15, d: 4 }))).toEqual([
      ['(120 + 15) / (3 + 4)', false],
      ['135 / 7', false],
      ['19.2857', true],
    ]);
    expect(linesOf(exerciseWith('sqrt(a) * sqrt(a)', { a: 2 }))).toEqual([
      ['sqrt(2) · sqrt(2)', false],
      ['1.41421 · 1.41421', true],
      ['2', false],
    ]);
  });

  it('does not call the noise of binary fractions rounding', () => {
    expect(linesOf(exerciseWith('a + b', { a: 0.1, b: 0.2 })).at(-1)).toEqual(['0.3', false]);
  });
});

it('accepts answers around the result, by a share of it or by a fixed amount', () => {
  const rangeOf = (type: 'absolute' | 'relative', value: number, result: number) =>
    acceptedRange(draw(exerciseWith('a', { a: result }, { tolerance: { type, value } })));
  expect(rangeOf('relative', 0.25, 8)).toEqual({ from: 6, to: 10 });
  expect(rangeOf('relative', 0.25, -8)).toEqual({ from: -10, to: -6 });
  expect(rangeOf('absolute', 0.5, -8)).toEqual({ from: -8.5, to: -7.5 });
});
