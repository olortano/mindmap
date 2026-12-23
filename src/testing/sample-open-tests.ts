import type { Grade, OpenAnswer, OpenQuestion, OpenTest } from '../domain/open-test/open-test';

export const openTestId = (digit: number) => `c3a91e57-60d2-4b7f-8e15-2f9b04d6a7c${digit}`;

export function sampleQuestion(change: Partial<OpenQuestion> = {}): OpenQuestion {
  return {
    about: 'Prędkość',
    text: 'Czym jest "prędkość"?',
    reference: "To droga / czas,\n\nczyli ½ x² w 'zadaniu' 🚀.",
    terms: ['droga', 'czas'],
    ...change,
  };
}

export function sampleAnswer(change: Partial<OpenAnswer> = {}): OpenAnswer {
  return {
    question: sampleQuestion(),
    text: 'Droga przez czas; \\ "żółć"',
    grade: { by: 'model', score: 72, right: ['Droga i czas.'], missing: [] },
    ...change,
  };
}

const self = (verdict: 'correct' | 'partial' | 'incorrect'): Grade => ({ by: 'self', verdict });

/** Uses every column: a model grade, a grade of the student and an empty answer. */
export function sampleOpenTest(digit = 1, change: Partial<OpenTest> = {}): OpenTest {
  return {
    id: openTestId(digit),
    subjectId: 'physics',
    locale: 'pl',
    madeBy: 'model',
    startedAt: 100,
    finishedAt: 200,
    answers: [
      sampleAnswer(),
      sampleAnswer({
        question: sampleQuestion({ about: 'Droga', terms: [] }),
        text: '',
        grade: self('incorrect'),
      }),
      sampleAnswer({ grade: self('partial') }),
    ],
    ...change,
  };
}
