import { describe, expect, it } from 'vitest';
import { parseFormula, solve } from '../domain/exercises/formula';
import { drawTask } from '../domain/exercises/task';
import type { ExerciseParameter } from '../domain/knowledge/subject';
import { starterSubjects } from './starter-subjects';

const exercises = starterSubjects().flatMap((subject) =>
  subject.exercises.map((exercise) => [`${subject.id}/${exercise.id}`, exercise] as const),
);

it('ships these exercises', () => {
  expect(exercises.map(([name]) => name)).toEqual([
    'microeconomics/equilibrium-price',
    'microeconomics/maximum-profit',
    'microeconomics/midpoint-elasticity',
    'microeconomics/optimal-quantity',
    'statistics/at-least-one-success',
    'statistics/combined-mean',
    'statistics/margin-of-error-known-sigma',
    'statistics/one-sample-z-statistic',
  ]);
});

/** Every combination of the smallest, the middle and the largest value of each parameter. */
function extremes(parameters: readonly ExerciseParameter[]): ReadonlyMap<string, number>[] {
  return parameters.reduce<ReadonlyMap<string, number>[]>(
    (combinations, { name, min, max, step }) => {
      const middle = min + Math.floor((max - min) / step / 2) * step;
      return combinations.flatMap((values) =>
        [min, middle, max].map((value) => new Map([...values, [name, value]])),
      );
    },
    [new Map()],
  );
}

describe.each(exercises)('%s', (_name, exercise) => {
  it('has a finite result at the edges of its parameters', () => {
    const formula = parseFormula(exercise.answer.formula);
    const combinations = extremes(exercise.parameters);
    expect(combinations).toHaveLength(3 ** exercise.parameters.length);
    for (const values of combinations) {
      const result = solve(formula, values).at(-1);
      expect(result).toEqual({ type: 'number', value: expect.any(Number) });
    }
  });

  it('draws 50 variants that can be solved and stay within the bounds', () => {
    for (let variant = 1; variant <= 50; variant += 1) {
      const task = drawTask(exercise, variant);
      expect(Number.isFinite(task?.result)).toBe(true);
      for (const { name, min, max, step } of exercise.parameters) {
        const value = task?.values.get(name) ?? Number.NaN;
        expect(value).toBeGreaterThanOrEqual(min);
        expect(value).toBeLessThanOrEqual(max);
        const steps = (value - min) / step;
        expect(steps).toBeCloseTo(Math.round(steps), 9);
      }
    }
  });

  it('names every parameter in both prompts', () => {
    for (const { name } of exercise.parameters) {
      expect(exercise.prompt.pl).toContain(`{{${name}}}`);
      expect(exercise.prompt.en).toContain(`{{${name}}}`);
    }
  });
});
