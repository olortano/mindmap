import { expect, it } from 'vitest';
import { parseReply } from './reply';

it.each([
  'topic: costs-and-profit\n\nZysk rośnie.',
  'topic: costs-and-profit\nZysk rośnie.',
  '\n\n  Topic: costs-and-profit  \r\n\r\nZysk rośnie.\r\n',
  '**Topic:** `costs-and-profit`\n\nZysk rośnie.',
  '**topic: costs-and-profit**\n\nZysk rośnie.',
  '### TOPIC: <costs-and-profit>\nZysk rośnie.',
  '> - `topic: costs-and-profit`.\nZysk rośnie.',
  'Temat: "costs-and-profit"\nZysk rośnie.',
])('reads the topic from %j', (reply) => {
  expect(parseReply(reply)).toEqual({ claimedTopicId: 'costs-and-profit', text: 'Zysk rośnie.' });
});

it.each(['topic: none\n\nHi', '**Topic:** None.\nHi', 'topic:\nHi'])(
  'drops the line without a topic from %j',
  (reply) => {
    expect(parseReply(reply)).toEqual({ claimedTopicId: null, text: 'Hi' });
  },
);

it.each([
  'Topic sentences open a paragraph.',
  'Topic: demand is the first thing to learn.',
  'Topical: demand',
  'Demand falls.\ntopic: price-elasticity',
  'Two\n\nparagraphs',
])('keeps all of %j', (reply) => {
  expect(parseReply(reply)).toEqual({ claimedTopicId: null, text: reply });
});

it.each(['', ' \r\n ', 'topic: costs-and-profit', 'topic: costs-and-profit\n\n'])(
  'finds no text in %j',
  (reply) => {
    expect(parseReply(reply).text).toBe('');
  },
);

it('keeps the lines and the indentation of the answer', () => {
  expect(parseReply('topic: demand\r\n\r\n1. One\r\n   - two').text).toBe('1. One\n   - two');
});

it('reads a long hostile line at once', () => {
  const text = `topic:${' '.repeat(100_000)}!`;
  expect(parseReply(text)).toEqual({ claimedTopicId: null, text });
}, 1000);
