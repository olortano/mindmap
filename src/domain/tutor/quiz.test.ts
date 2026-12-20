import { describe, expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import { seededRandom } from '../../testing/seeded-random';
import type { GlossaryTerm, Subject, Topic } from '../knowledge/subject';
import { quizExercise, quizQuestions } from './quiz';

const sourceRef = { type: 'own-words', note: 'Written for tests.' } as const;
const same = (text: string) => ({ pl: text, en: text });
const term = (id: string, pl: string, en: string): GlossaryTerm => ({
  id,
  term: { pl, en },
  definition: { pl: `Definicja: ${id}`, en: `Definition: ${id}` },
  sourceRef,
});
const topic = (id: string, ...glossaryIds: readonly string[]): Topic => ({
  id,
  title: same(id),
  summary: same(id),
  body: same(id),
  glossaryIds,
  sourceRef,
});

const MEDIAN = term('median', 'mediana', 'median');
const VARIANCE = term('variance', 'wariancja', 'variance');
const ERROR = term('error', 'błąd standardowy', 'standard error');
const LEVEL = term('level', 'poziom ufności', 'confidence level');
const VALUE = term('value', 'wartość p', 'p-value');
const describing = topic('describing', 'median', 'variance');
const testing = topic('testing', 'error', 'level', 'value');
const statistics: Subject = {
  ...sampleSubject('statistics'),
  topics: [describing, testing],
  glossary: [MEDIAN, VARIANCE, ERROR, LEVEL, VALUE],
};

const questionsFor = (question: string, about: Topic | null, subject = statistics) =>
  quizQuestions(subject, question, about, 'pl', seededRandom(1));
const termsOf = (...args: Parameters<typeof questionsFor>) =>
  questionsFor(...args).map(({ termId }) => termId);

describe('quizQuestions', () => {
  it('asks about the terms in the question first and then about those of the topic', () => {
    expect(termsOf('Czym jest wariancja?', testing)).toEqual(['variance', 'error', 'level']);
    expect(termsOf('poziomy ufności i mediana', testing)).toEqual(['level', 'median', 'error']);
    expect(termsOf('Co to jest mediana?', describing)).toEqual(['median', 'variance']);
  });

  it('offers the right term among distinct ones and prefers those of the same topic', () => {
    const [question] = questionsFor('wartość p', null);
    expect(question?.chosenId).toBeNull();
    expect([...(question?.optionIds ?? [])].sort()).toEqual(['error', 'level', 'median', 'value']);
  });

  it('puts the right answer in different places', () => {
    const places = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
      quizQuestions(statistics, 'mediana', null, 'pl', seededRandom(seed))[0]?.optionIds.indexOf(
        'median',
      ),
    );
    expect(new Set(places).size).toBeGreaterThan(1);
  });

  it('has no questions without a fitting term', () => {
    expect(questionsFor('pogoda', null)).toEqual([]);
    expect(questionsFor('pogoda', topic('empty'))).toEqual([]);
    expect(questionsFor('pogoda', topic('outdated', 'dropped-term'))).toEqual([]);
  });

  it('needs two terms with different names', () => {
    const glossary = [MEDIAN, term('median-again', 'Mediana', 'middle value')];
    expect(questionsFor('mediana', null, { ...statistics, glossary })).toEqual([]);
    const withThird = { ...statistics, glossary: [...glossary, LEVEL] };
    const [question] = questionsFor('mediana', null, withThird);
    expect([...(question?.optionIds ?? [])].sort()).toEqual(['level', 'median']);
  });
});

describe('quizExercise', () => {
  const question = { termId: 'variance', optionIds: ['median', 'variance'], chosenId: null };

  it('shows the definition and the names in the language of the app', () => {
    expect(quizExercise(question, statistics.glossary, 'pl')).toEqual({
      prompt: 'Definicja: variance',
      options: ['mediana', 'wariancja'],
      correctIndex: 1,
    });
    expect(quizExercise(question, statistics.glossary, 'en')).toEqual({
      prompt: 'Definition: variance',
      options: ['median', 'variance'],
      correctIndex: 1,
    });
  });

  it('is null when the knowledge base has dropped any of the terms', () => {
    expect(quizExercise(question, [MEDIAN], 'pl')).toBeNull();
    expect(quizExercise(question, [VARIANCE], 'pl')).toBeNull();
  });
});
