import type { TutorMessage } from './thread';
import { areSameWords, isSameWord, type Locale, type Word, wordsOf } from './words';

/** A typed question. `nie rozumiem` stands for the one before, and `dlaczego?` adds to it. */
export interface AskedQuestion {
  readonly text: string;
  readonly content: readonly Word[];
  readonly sentAt: number;
  readonly isAnswered: boolean;
}

/**
 * Words that do not say what a question is about, folded. `nie`, `dlaczego`, `not` and `why` are
 * missing on purpose, because they change the question.
 */
const FILLERS: Readonly<Record<Locale, readonly (readonly string[])[]>> = {
  pl: phrases(
    'nie rozumiem|nie zrozumialem|nie zrozumialam|nie do konca rozumiem|nie wiem|nie lapie|nie czaje',
    'nie kumam|nie ogarniam|o co chodzi|jeszcze raz|raz jeszcze|od nowa|od poczatku|po prostu',
    'ponownie|znowu|znow|nadal|dalej|wciaz|prosze|dziekuje|dzieki|hej|ok|no|ale|a|i|oraz|wiec|czyli',
    'co|czym|czy|jaki|jaka|jakie|jest|sa|to|ten|ta|te|tego|tej|tym|sie|mi|mnie',
    'w|we|z|ze|na|o|do|znaczy|oznacza|chce|moge|mozesz|moglbys|moglabys|prosilbym|prosilabym',
    'wyjasnij|wyjasnic|wyjasnisz|wyjasnienie|wytlumacz|wytlumaczyc|wytlumaczysz|tlumacz',
    'objasnij|opisz|opowiedz|powiedz|przypomnij|powtorz|zdefiniuj|definicja|definicje|pojecie',
  ),
  en: phrases(
    "don't understand|dont understand|do not understand|didn't understand|did not understand",
    "don't get|dont get|do not get|didn't get|don't know|dont know|do not know|not sure",
    'once more|one more time|once again|again|still|please|thanks|thank you|hi|hello|ok|so|and|but',
    "what|what's|whats|is|are|do|does|did|it|it's|this|that|the|a|an|of|in|on|to|for|about",
    "i|i'm|me|you|can|could|would|explain|define|describe|tell|repeat|remind|definition|meaning",
  ),
};

/** Folded words that say nothing without the question before them. */
const FOLLOW_UPS: Readonly<Record<Locale, readonly string[]>> = {
  pl: ['dlaczego', 'czemu', 'po', 'jak', 'skad', 'kiedy', 'gdzie', 'nie', 'tak'],
  en: ['why', 'how', 'when', 'where', 'not', 'no', 'yes'],
};

export function contentWords(text: string, locale: Locale): readonly Word[] {
  const words = wordsOf(text, locale);
  const content: Word[] = [];
  for (let index = 0; index < words.length; ) {
    const filler = FILLERS[locale].find((phrase) =>
      phrase.every((word, offset) => words[index + offset]?.spellings[0] === word),
    );
    if (filler === undefined) content.push(...words.slice(index, index + 1));
    index += filler?.length ?? 1;
  }
  return content;
}

/** Word order does not matter, except next to numbers and signs: 5 / 3 is not 3 / 5. */
export function isSameContent(a: readonly Word[], b: readonly Word[], locale: Locale): boolean {
  if ([...a, ...b].some(isFigure)) return areSameWords(a, b, locale);
  const covers = (some: readonly Word[], all: readonly Word[]) =>
    all.every((word) => some.some((other) => isSameWord(word, other, locale)));
  return covers(a, b) && covers(b, a);
}

/** The typed questions in order. An answer counts only when it directly follows the question. */
export function questionsOf(
  messages: readonly TutorMessage[],
  locale: Locale,
): readonly AskedQuestion[] {
  const questions: AskedQuestion[] = [];
  messages.forEach(({ request, text, sentAt }, index) => {
    if (request !== 'question') return;
    const isAnswered = messages[index + 1]?.role === 'tutor';
    questions.push({ ...inContext(text, questions.at(-1), locale), sentAt, isAnswered });
  });
  return questions;
}

function inContext(text: string, previous: AskedQuestion | undefined, locale: Locale) {
  const content = contentWords(text, locale);
  const isFollowUp = content.every(({ spellings: [word] }) => FOLLOW_UPS[locale].includes(word));
  if (previous === undefined || !isFollowUp) return { text, content };
  const added = content.filter(
    (word) => !previous.content.some((other) => isSameWord(word, other, locale)),
  );
  if (added.length === 0) return { text: previous.text, content: previous.content };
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
