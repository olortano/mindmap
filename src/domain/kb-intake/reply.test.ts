import { describe, expect, it } from 'vitest';
import { appealReply, elasticityReply } from '../../testing/sample-study-set';
import { type ChunkContent, parseReply } from './reply';
import { freeId, toSlug } from './slug';

const parse = (text: string, earlier: readonly string[] = [], allowsExercises = true) =>
  parseReply(text, new Set(earlier), allowsExercises);
const problemsOf = (content: unknown, earlier: readonly string[] = []) => {
  const parsed = parse(JSON.stringify(content), earlier);
  return parsed.ok ? [] : parsed.problems.map(({ path, code }) => `${path} ${code}`);
};
const json = JSON.stringify(elasticityReply, null, 2);
const read = { ok: true, content: elasticityReply };

describe('a reply', () => {
  it.each([
    ['alone', json],
    ['in a Markdown fence', `\`\`\`json\n${json}\n\`\`\``],
    ['after a greeting', `Here is the JSON:\n\n${json}\n\nLet me know if it helps!`],
    ['after thoughts with braces', `<think>Use {"topics": []}?</think>\n${json}`],
    ['with commas before brackets', json.replace(/(["\]}\d])\n(\s*[\]}])/g, '$1,\n$2')],
  ])('is read %s', (_name, text) => {
    expect(parse(text)).toEqual(read);
  });

  it('keeps a comma before a bracket inside a text', () => {
    const answer = { pl: 'Lista: [a,] i {b,} oraz "c,"]', en: 'A \\ ,} ' };
    const [card] = elasticityReply.flashcards;
    const content = { ...elasticityReply, flashcards: [{ ...card, answer }] };
    const parsed = parse(`${JSON.stringify(content).slice(0, -1)},}`);
    expect(parsed).toEqual({ ok: true, content });
  });

  it.each(['', 'Sorry, I cannot help.', '[]', json.slice(0, -40), '}{', `${json}${json}`])(
    'that is no single object is reported once: %#',
    (text) => {
      expect(parse(text)).toEqual({ ok: false, problems: [{ path: '', code: 'not-json' }] });
    },
  );

  it('may leave the exercises out', () => {
    const { exercises: _, ...rest } = appealReply;
    expect(parse(JSON.stringify(rest))).toEqual({ ok: true, content: appealReply });
  });

  it('loses exercises that nobody asked for, even broken ones', () => {
    const content = { ...elasticityReply, exercises: [] };
    expect(parse(json, [], false)).toEqual({ ok: true, content });
    expect(parse(JSON.stringify({ ...content, exercises: 'none' }), [], false)).toEqual({
      ok: true,
      content,
    });
  });

  it('may write ids by hand, the same way in both places', () => {
    const [topic, deadline] = appealReply.topics;
    const parsed = parse(
      JSON.stringify({
        ...appealReply,
        topics: [
          { ...topic, id: 'Ósma Zasada' },
          { ...deadline, parentId: 'ósma zasada!' },
        ],
        flashcards: [{ ...appealReply.flashcards[0], topicId: 'OSMA_ZASADA' }],
        terms: [],
      }),
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
    expect(parsed.content.topics.map(({ id, parentId }) => [id, parentId])).toEqual([
      ['osma-zasada', null],
      ['appeal-deadline', 'osma-zasada'],
    ]);
    expect(parsed.content.flashcards[0]?.topicId).toBe('osma-zasada');
  });

  it.each<[string, (content: ChunkContent) => object, string]>([
    ['an unknown field', (content) => ({ ...content, sources: [] }), 'sources unknown-field'],
    ['no flashcards', ({ flashcards: _, ...rest }) => rest, 'flashcards missing'],
    [
      'one language',
      (content) => ({ ...content, subject: { ...content.subject, title: { en: 'Appeal' } } }),
      'subject.title.pl missing',
    ],
    [
      'an empty text',
      (content) => ({ ...content, subject: { ...content.subject, title: { pl: ' ', en: 'a' } } }),
      'subject.title.pl bad-format',
    ],
    [
      'an id without a letter',
      (content) => ({ ...content, terms: [{ ...content.terms[0], id: '—' }] }),
      'terms[0].id bad-format',
    ],
    [
      'a flashcard about nothing',
      (content) => ({
        ...content,
        flashcards: [{ ...content.flashcards[0], topicId: 'nope' }],
      }),
      'flashcards[0].topicId out-of-range',
    ],
    [
      'an endless list',
      (content) => ({ ...content, terms: Array(101).fill(content.terms[0]) }),
      'terms out-of-range',
    ],
    [
      'no topics at all',
      (content) => ({ ...content, topics: [], flashcards: [], terms: [] }),
      'topics missing',
    ],
  ])('with %s is refused', (_name, change, problem) => {
    expect(problemsOf(change(appealReply))).toEqual([problem]);
  });

  it('places a topic under an earlier one only, so the map has no cycles', () => {
    const [topic, deadline] = appealReply.topics;
    const topics = (first: string | null, second: string | null) => ({
      ...appealReply,
      topics: [
        { ...topic, parentId: first },
        { ...deadline, parentId: second },
      ],
    });
    expect(problemsOf(topics('appeal-deadline', 'appeal'))).toEqual([
      'topics[0].parentId out-of-range',
    ]);
    expect(problemsOf(topics('appeal', 'appeal-deadline'))).toEqual([
      'topics[0].parentId out-of-range',
      'topics[1].parentId out-of-range',
    ]);
    expect(problemsOf(topics('procedure', 'procedure'), ['procedure'])).toEqual([]);
  });

  it('may use topics of earlier chunks without topics of its own', () => {
    const content = { ...appealReply, topics: [] };
    expect(problemsOf(content, ['appeal', 'appeal-deadline'])).toEqual([]);
  });
});

describe('ids', () => {
  it.each([
    ['Żółta łódź: H₀ (2)', 'zolta-lodz-h0-2'],
    ['--a__b--', 'a-b'],
    [`${'a'.repeat(63)}-b`, 'a'.repeat(63)],
    ['—', ''],
    ['Закон', ''],
    ['SK-learn linear regression 2', 'sklearnlinearregression2'],
  ])('of %j is %j', (text, id) => {
    expect(toSlug(text)).toBe(id);
  });

  it('take the next free number and stay within 64 characters', () => {
    const taken = new Set(['a', 'a-2', 'b'.repeat(64)]);
    const isTaken = (id: string) => taken.has(id);
    expect(freeId('c', isTaken)).toBe('c');
    expect(freeId('a', isTaken)).toBe('a-3');
    expect(freeId('b'.repeat(64), isTaken)).toBe(`${'b'.repeat(62)}-2`);
  });
});
