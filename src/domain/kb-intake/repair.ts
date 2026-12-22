import type { ProblemCode } from '../decoding/decoder';
import type { Finding } from '../kb-contrib/finding';
import type { JsonString } from '../kb-contrib/json';
import type { TutorPrompt } from '../tutor/prompt';

/** What is wrong with a reply that cannot be used at all. */
export interface ReplyProblem {
  readonly path: string;
  readonly code: ProblemCode | 'cut-off';
}

const PROBLEMS: Readonly<Record<ProblemCode, string>> = {
  'not-json': 'the answer is not one valid JSON object',
  'unsupported-version': 'wrong version',
  missing: 'is missing',
  'unknown-field': 'is not a part of the shape',
  'wrong-type': 'has the wrong type',
  'out-of-range':
    'is not allowed here; "parentId" and "topicId" need the id of a topic that exists or is listed earlier, and a list must not be too long',
  'bad-format': 'is empty or badly written',
  duplicate: 'appears twice',
};

const RULES: Readonly<Record<Finding['gate'], string>> = {
  1: 'breaks the rules of the shape',
  2: 'the formula must work for every value of its parameters',
  3: 'personal data must not appear',
  4: 'only plain text may appear',
};

const MAX_LINES = 20;

export function describeProblem({ path, code }: ReplyProblem): string {
  return code === 'cut-off' ? 'the answer was cut off' : `${path || 'answer'}: ${PROBLEMS[code]}`;
}

/** Private data in a finding is masked already. */
export function describeFinding({ gate, file, path, code, detail }: Finding): string {
  const place = `${file.replace(/^subjects\/[^/]+\//, '').replace(/\.json$/, '')} ${path}`.trim();
  return `${place}: ${RULES[gate]} (${code}${detail === null ? '' : `: ${detail}`})`;
}

export function describeCopied({ path, text }: JsonString): string {
  return `${path}: copied from the material, write it in your own words: "${text}"`;
}

/** Shows the model its answer and what is wrong with it. */
export function askForRepair(
  { system, messages }: TutorPrompt,
  answer: string,
  problems: readonly string[],
): TutorPrompt {
  const lines = problems.slice(0, MAX_LINES).map((problem) => `- ${problem}`);
  const text = `Your answer has these problems:\n${lines.join('\n')}\n\nCorrect them and send the whole JSON object again, and nothing else.`;
  return {
    system,
    messages: [...messages, { role: 'assistant', text: answer }, { role: 'user', text }],
  };
}

/** Leaves the long answer out, because it would take the room that the next one needs. */
export function askForLess({ system, messages }: TutorPrompt): TutorPrompt {
  const note =
    'An earlier answer to this was too long and got cut off. Give at most half as many items, with shorter texts.';
  return {
    system,
    messages: messages.map(({ role, text }, index) =>
      index === messages.length - 1 ? { role, text: `${text}\n\n${note}` } : { role, text },
    ),
  };
}
