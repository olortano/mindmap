import { elasticityExercise } from './sample-study-set';

/** One Markdown file, so its key is "F1". `appealMapReply` is an answer to it. */
export const APPEAL_NOTES =
  '# Odwołanie\n\nStrona ma 14 dni na odwołanie.\n\n## Termin\n\nTermin biegnie od doręczenia.\n\n## Organ\n\nSprawę bada organ wyższego stopnia.';

export const text = (pl: string, en = pl) => ({ pl, en });

export interface ReplyTopic {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: { readonly pl: string; readonly en: string };
  readonly note: { readonly pl: string; readonly en: string };
  readonly source: readonly string[];
}

export const replyTopic = (
  id: string,
  title: string,
  note: string,
  source: readonly string[],
  parentId: string | null = null,
): ReplyTopic => ({ id, parentId, title: text(title), note: text(note), source });

/** The shape of every answer: `topics` is the map, and the other lists are for learning it. */
export const appealMapReply = {
  description: text('Jak odwołać się od decyzji urzędu.', 'How to appeal a decision.'),
  topics: [
    replyTopic('appeal', 'Odwołanie', 'Strona ma 14 dni na odwołanie. Dalej są termin i organ.', [
      'F1',
    ]),
    replyTopic('deadline', 'Termin', 'Termin biegnie od doręczenia decyzji.', ['F1'], 'appeal'),
    replyTopic('authority', 'Organ', 'Sprawę bada organ wyższego stopnia.', ['F1'], 'appeal'),
  ],
  flashcards: [
    {
      topicId: 'deadline',
      question: text('Ile dni ma strona na odwołanie?', 'How many days are there to appeal?'),
      answer: text('14 dni od doręczenia.', '14 days from delivery.'),
    },
  ],
  terms: [
    {
      id: 'appeal-term',
      topicId: 'appeal',
      term: text('odwołanie', 'appeal'),
      definition: text('Prośba o zbadanie sprawy przez organ wyższego stopnia.'),
    },
  ],
};

/** With a formula in the material, the answer may hold exercises too. */
export const elasticityMapReply = {
  ...appealMapReply,
  topics: [replyTopic('elasticity', 'Elastyczność', 'Wzór: E = dQ / dP.', ['F1'])],
  flashcards: [],
  terms: [],
  exercises: [elasticityExercise],
};
