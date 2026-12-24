/**
 * What `scripts/check-open-tests.ts` runs on real files: the app's own way to an open-ended test, then
 * checks that do not use the rule of the app, so that a mistake in the rule shows.
 */
import { courseScope } from '../app/open-test-scope';
import { type Outcome, questionsFromDevice, questionsFromModel } from '../app/open-test-work';
import { buildDeviceMap } from '../domain/course/device-map';
import { type ListedTopic, topicName } from '../domain/course/topic';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { fold } from '../domain/knowledge/fold';
import type { OpenQuestion, OpenTest } from '../domain/open-test/open-test';
import { withoutHoles } from '../domain/open-test/statements';
import type { ProviderSettings } from '../domain/tutor/provider';
import { readTopicFiles, readTopics } from '../storage/course-topics';
import type { LocalDatabase } from '../storage/database';
import { readSubjects } from '../storage/subjects';

interface TestJob {
  readonly database: LocalDatabase;
  readonly subjectId: string;
  /** A part of the name of a topic. Null for the whole subject. */
  readonly topic: string | null;
  readonly settings: ProviderSettings | null;
  /** How many tests to make, each after the one before is finished. */
  readonly tests: number;
}

interface CheckedQuestion {
  readonly about: string;
  readonly question: string;
  /** The specific thing that it asks about, in the words of the material or of the model. */
  readonly asksAbout: string;
  readonly problems: readonly string[];
}

export async function subjectIds(database: LocalDatabase): Promise<readonly string[]> {
  return (await readSubjects(database)).map(({ id }) => id);
}

export async function checkTests(
  job: TestJob,
): Promise<readonly (readonly CheckedQuestion[] | string)[]> {
  const { database, subjectId, settings } = job;
  const subject = (await readSubjects(database)).find(({ id }) => id === subjectId);
  if (subject === undefined) throw new Error(`No subject ${subjectId}`);
  const topics = (await readTopics(database)).filter((topic) => topic.subjectId === subjectId);
  const chosen =
    job.topic === null
      ? null
      : topics.find(
          (topic) => topic.files.length > 0 && topicName(topic).includes(job.topic ?? ''),
        );
  if (chosen === undefined) throw new Error(`No topic with files is named ${job.topic}`);
  const material = await materialOf(database, chosen === null ? topics : [chosen]);
  const earlier: OpenTest[] = [];
  const results: (readonly CheckedQuestion[] | string)[] = [];
  const replies = new Map();
  for (let round = 1; round <= job.tests; round += 1) {
    const wanted = {
      database,
      subject: { ...subject, flashcards: [] } satisfies StudySubject,
      topics,
      earlier,
      scopeId: chosen === null ? null : courseScope(chosen.id),
      locale: 'pl',
      now: 0,
    } as const;
    const outcome: Outcome<readonly OpenQuestion[]> =
      settings === null
        ? await questionsFromDevice(wanted)
        : await questionsFromModel(
            wanted,
            {
              settings,
              signal: new AbortController().signal,
              replies,
              onProgress: ({ finished, total }) => console.log(`      ${finished}/${total}`),
            },
            { readKey: async () => null, isOnline: () => true },
          );
    if (!outcome.ok) {
      results.push(outcome.failure);
      break;
    }
    const madeBy = settings === null ? 'device' : 'model';
    results.push(checked(outcome.value, material, madeBy));
    earlier.unshift(finishedTest(subjectId, round, madeBy, outcome.value));
  }
  return results;
}

interface Piece {
  readonly about: string;
  readonly text: string;
}

/** Both the saved map and a new one, because the app takes either. */
async function materialOf(
  database: LocalDatabase,
  topics: readonly ListedTopic[],
): Promise<readonly Piece[]> {
  const pieces = await Promise.all(
    topics.map(async (topic) => {
      const made = buildDeviceMap(topic, await readTopicFiles(database, topic.id), 0);
      return [topic.map?.set, made].flatMap((set) =>
        (set?.subject.topics ?? []).map(({ title, body }) => ({ about: title.pl, text: body.pl })),
      );
    }),
  );
  return pieces.flat();
}

const TEMPLATES = [/własnymi słowami/i, /co jest w (?:nim|niej|nich) najważniejsze/i];
/** Only a title or a term, also a term that is not the title of the passage. */
const NAME_ONLY =
  /^(?:co (?:to jest|to są|oznacza|znaczy)|czym (?:jest|są)|omów|opisz|scharakteryzuj)\s+(?:temat |pojęcie |termin )?[„"]?[^,?]{1,60}\?$/i;

/** "Jaką datą", "Jakie formy pracy", "Z czego wynika": a specific thing that the material does not name.
 * Also what one author says in a list of definitions. */
const ASKS_FOR_KIND =
  /„[^”]*defini[^”]*”.*\((?:19|20)\d{2}\)”|(?<!\p{L})(?:dat[aęąy]|ile|ilu|czyj\p{L}*|kiedy|godzin\p{L}*|z czego wynika|wymień jej punkty|(?:jak(?:i|a|ie|ą|ich|im|imi|iej|iego|iemu)|któr\p{L}+)\s(?!jest|są|był)\p{L}{4,})(?!\p{L})/iu;

const squeezed = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, '');
const numbersIn = (text: string) =>
  (text.replace(/(?<=\d)[ \u00A0\u202F.,](?=\d{3}(?!\d))/g, '').match(/\d+/g) ?? []).map(Number);
/** Words of four letters or more, and abbreviations. */
const stemsIn = (text: string) =>
  (text.match(/\p{L}{4,}|(?<!\p{L})\p{Lu}{2,3}(?!\p{L})/gu) ?? []).map((word) =>
    fold(word).slice(0, 5),
  );
/** The wording of the app or the model, without what it quotes. */
const ownWords = (text: string) => text.replace(/„[^”]*”/g, '„”');

function checked(
  questions: readonly OpenQuestion[],
  material: readonly Piece[],
  madeBy: OpenTest['madeBy'],
): readonly CheckedQuestion[] {
  const asked = new Set<string>();
  return questions.map(({ about, text, reference }) => {
    const own = material.filter((piece) => piece.about === about);
    const source = own.map((piece) => `${piece.about}\n${piece.text}`).join('\n');
    const known = new Set(numbersIn(source));
    const named = new Set(stemsIn(about));
    const inSource = new Set(stemsIn(source));
    const beyondTitle = stemsIn(text).filter((stem) => !named.has(stem) && inSource.has(stem));
    const isNumeric = numbersIn(text.replace(about, '')).some((number) => known.has(number));
    const quotesMore = [...text.matchAll(/„([^”]*)”/g)]
      .flatMap(([, quote = '']) => quote.split('___').map(squeezed))
      .filter((words) => words !== '' && !squeezed(about).includes(words))
      .some((words) => squeezed(source).includes(words));
    // The device leaves out a bracket whose address or number is gone, and puts the title before the
    // description when the title is the answer.
    const quotable = own.map((piece) => `${piece.about}\n${withoutHoles(piece.text)}`).join('\n');
    const said = reference.startsWith(`${about}: `) ? reference.slice(about.length + 2) : reference;
    const isQuoted = [source, quotable].some((text) => squeezed(text).includes(squeezed(said)));
    const problems = [
      ...(own.length === 0 ? ['no such passage'] : []),
      ...(TEMPLATES.some((template) => template.test(ownWords(text))) || NAME_ONLY.test(text)
        ? ['template']
        : []),
      ...(beyondTitle.length === 0 && !isNumeric && !quotesMore && !ASKS_FOR_KIND.test(text)
        ? ['only the title']
        : []),
      ...numbersIn(`${text} ${reference}`)
        .filter((number) => number > 12 && !known.has(number))
        .map((number) => `number ${number} is not in the passage`),
      ...(madeBy === 'device' && !isQuoted ? ['the reference is not a quote'] : []),
      ...(asked.has(squeezed(text)) ? ['asked twice'] : []),
    ];
    asked.add(squeezed(text));
    return { about, question: text, asksAbout: reference, problems };
  });
}

function finishedTest(
  subjectId: string,
  round: number,
  madeBy: OpenTest['madeBy'],
  questions: readonly OpenQuestion[],
): OpenTest {
  return {
    id: `00000000-0000-4000-8000-${String(round).padStart(12, '0')}`,
    subjectId,
    locale: 'pl',
    madeBy,
    startedAt: round,
    finishedAt: round,
    answers: questions.map((question) => ({
      question,
      text: '',
      grade: { by: 'self', verdict: 'correct' },
    })),
  };
}
