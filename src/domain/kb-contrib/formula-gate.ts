import { type Formula, FormulaError, parseFormula, solve, variablesIn } from '../exercises/formula';
import { seededRandom } from '../exercises/seeded-random';
import { hash, stepCount, valueAt } from '../exercises/task';
import type { Finding } from './finding';
import type { ExerciseFile } from './schema';
import type { Loaded } from './schema-gate';

const RANDOM_DRAWS = 20;

/** Gate 2: every formula gives a number for the smallest, middle, largest and 20 drawn inputs. */
export function checkFormulas(exercises: readonly Loaded<ExerciseFile>[]): readonly Finding[] {
  return exercises.flatMap(({ file, data }) => {
    const finding = (path: string, code: Finding['code'], detail: string | null): Finding => ({
      gate: 2,
      file,
      path,
      code,
      detail,
    });
    const source = data.answer.formula;
    const formula = attempt(() => parseFormula(source));
    if (formula instanceof FormulaError) return [finding('answer.formula', formula.code, source)];

    const used = new Set(variablesIn(formula));
    const declared = new Set(data.parameters.map(({ name }) => name));
    const undeclared = [...used]
      .filter((name) => !declared.has(name))
      .map((name) => finding('answer.formula', 'unknown-name', name));
    const unused = data.parameters.flatMap(({ name }, index) =>
      used.has(name) ? [] : [finding(`parameters[${index}]`, 'unused-parameter', name)],
    );
    const failure = undeclared.length === 0 ? firstFailure(formula, data) : null;
    const failed =
      failure === null ? [] : [finding('answer.formula', failure.code, failure.inputs)];
    return [...undeclared, ...unused, ...failed];
  });
}

function firstFailure(
  formula: Formula,
  exercise: ExerciseFile,
): { readonly code: FormulaError['code']; readonly inputs: string } | null {
  for (const values of samples(exercise)) {
    const result = attempt(() => solve(formula, values));
    if (result instanceof FormulaError) {
      const inputs = [...values].map(([name, value]) => `${name} = ${value}`).join(', ');
      return { code: result.code, inputs };
    }
  }
  return null;
}

function attempt<T>(run: () => T): T | FormulaError {
  try {
    return run();
  } catch (error) {
    if (error instanceof FormulaError) return error;
    throw error;
  }
}

function* samples({ id, parameters }: ExerciseFile): Generator<ReadonlyMap<string, number>> {
  for (let combination = 0; combination < 3 ** parameters.length; combination += 1) {
    yield new Map(
      parameters.map((parameter, index) => {
        const position = Math.floor(combination / 3 ** index) % 3;
        const step = Math.floor((stepCount(parameter) * position) / 2);
        return [parameter.name, valueAt(parameter, step)];
      }),
    );
  }
  const random = seededRandom(hash(id));
  for (let draw = 0; draw < RANDOM_DRAWS; draw += 1) {
    yield new Map(
      parameters.map((parameter) => {
        const step = Math.floor(random() * (stepCount(parameter) + 1));
        return [parameter.name, valueAt(parameter, step)];
      }),
    );
  }
}
