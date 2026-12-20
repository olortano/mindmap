import type { TutorMessage } from './thread';
import { areSameWords, isSameWord, type Locale, type Word, wordsOf } from './words';

/** A typed question. `nie rozumiem` stands for the one before, and `dlaczego?` adds to it. */
export interface AskedQuestion {
  readonly text: string;
  readonly content: readonly Word[];
  readonly sentAt: number;
  readonly isAnswered: boolean;
}

/** Ask for the same explanation again, folded. Alone they repeat the question before them. */
const REPEATS: Readonly<Record<Locale, readonly (readonly string[])[]>> = {
  pl: phrases(
    'nie rozumiem|nie zrozumialem|nie zrozumialam|nie do konca rozumiem|nie wiem|nie lapie|nie czaje',
    'nie kumam|nie ogarniam|o co chodzi|jeszcze raz|raz jeszcze|od nowa|od poczatku|ponownie|znowu|znow',
    'wyjasnij|wyjasnic|wyjasnisz|wyjasnienie|wytlumacz|wytlumaczyc|wytlumaczysz|tlumacz',
    'objasnij|opisz|opowiedz|powiedz|przypomnij|powtorz|zdefiniuj',
  ),
  en: phrases(
    "don't understand|dont understand|do not understand|didn't understand|did not understand",
    "don't get|dont get|do not get|didn't get|don't know|dont know|do not know|not sure",
    'once more|one more time|once again|again|explain|define|describe|tell|repeat|remind',
  ),
};

/**
 * Other words that do not say what a question is about, folded. `nie`, `dlaczego`, `not` and `why`
 * are missing on purpose, because they change the question.
 */
const FILLERS: Readonly<Record<Locale, readonly (readonly string[])[]>> = {
  pl: phrases(
    'po prostu|nadal|dalej|wciaz|prosze|dziekuje|dzieki|hej|ok|no|ale|a|i|oraz|wiec|czyli',
    'rozumiem|jasne|super|spoko|co|czym|czy|jaki|jaka|jakie|jest|sa|to|ten|ta|te|tego|tej|tym|sie|mi',
    'mnie|w|we|z|ze|na|o|do|znaczy|oznacza|chce|moge|mozesz|moglbys|moglabys|prosilbym|prosilabym',
    'definicja|definicje|pojecie',
  ),
  en: phrases(
    'still|please|thanks|thank you|hi|hello|ok|so|and|but|got it|i see|i understand|understood',
    "what|what's|whats|is|are|do|does|did|it|it's|this|that|the|a|an|of|in|on|to|for|about",
    "i|i'm|me|you|can|could|would|definition|meaning",
  ),
};

/** Folded words that say nothing without the question before them. */
const FOLLOW_UPS: Readonly<Record<Locale, readonly string[]>> = {
  pl: ['dlaczego', 'czemu', 'po', 'jak', 'skad', 'kiedy', 'gdzie', 'nie', 'tak'],
  en: ['why', 'how', 'when', 'where', 'not', 'no', 'yes'],
};

export function contentWords(text: string, locale: Locale): readonly Word[] {
  return read(text, locale).content;
}

function read(text: string, locale: Locale) {
  const words = wordsOf(text, locale);
  const phraseAt = (start: number, list: readonly (readonly string[])[]) =>
    list.find((phrase) =>
      phrase.every((word, offset) => words[start + offset]?.spellings[0] === word),
    );
  const content: Word[] = [];
  let asksAgain = false;
  for (let index = 0; index < words.length; ) {
    const repeat = phraseAt(index, REPEATS[locale]);
    const phrase = repeat ?? phraseAt(index, FILLERS[locale]);
    if (phrase === undefined) content.push(...words.slice(index, index + 1));
    asksAgain ||= repeat !== undefined;
    index += phrase?.length ?? 1;
  }
  return { content, asksAgain };
}

/** Word order does not matter, except next to numbers and signs: 5 / 3 is not 3 / 5. */
export function isSameContent(a: readonly Word[], b: readonly Word[], locale: Locale): boolean {
  if ([...a, ...b].some(isFigure)) return areSameWords(a, b, locale);
  const covers = (some: readonly Word[], all: readonly Word[]) =>
    all.every((word) => some.some((other) => isSameWord(word, other, locale)));
  return covers(a, b) && covers(b, a);
}

/** Leaves out messages that ask nothing, such as `Dziękuję!`. */
export function questionsOf(
  messages: readonly TutorMessage[],
  locale: Locale,
): readonly AskedQuestion[] {
  const questions: AskedQuestion[] = [];
  messages.forEach(({ request, text, sentAt }, index) => {
    if (request !== 'question') return;
    const meant = inContext(text, questions.at(-1), locale);
    if (meant === undefined) return;
    const isAnswered = messages[index + 1]?.role === 'tutor';
    questions.push({ text: meant.text, content: meant.content, sentAt, isAnswered });
  });
  return questions;
}

function inContext(text: string, previous: AskedQuestion | undefined, locale: Locale) {
  const { content, asksAgain } = read(text, locale);
  if (content.length === 0) return asksAgain ? previous : undefined;
  const isFollowUp = content.every(({ spellings: [word] }) => FOLLOW_UPS[locale].includes(word));
  if (previous === undefined || !isFollowUp) return { text, content };
  const added = content.filter(
    (word) => !previous.content.some((other) => isSameWord(word, other, locale)),
  );
  if (added.length === 0) return previous;
  return { text: `${previous.text} ${text}`, content: [...previous.content, ...added] };
}

function isFigure({ spellings: [word] }: Word): boolean {
  return /[^\p{L}']/u.test(word);
}

/** The longest phrases first, so that `nie rozumiem` wins over any of its words. */
function phrases(...lines: readonly string[]): readonly (readonly string[])[] {
  return lines
    .flatMap((line) => line.split('|'))
    .map((phrase) => phrase.split(' '))
    .sort((a, b) => b.length - a.length);
}
