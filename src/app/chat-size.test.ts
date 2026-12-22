import { expect, it } from 'vitest';
import { clampChat, cornerClearance, DEFAULT_CHAT_SIZE } from './chat-size';

it('keeps the chat between its smallest size and the room in the window', () => {
  expect(clampChat({ width: 10, height: 10 }, 900)).toEqual({ width: 320, height: 340 });
  expect(clampChat({ width: 2000, height: 2000 }, 900)).toEqual({ width: 380, height: 788 });
  expect(clampChat({ width: 350, height: 500 }, 900)).toEqual({ width: 350, height: 500 });
});

it('does not fall below the smallest height in a very low window', () => {
  expect(clampChat({ width: 350, height: 500 }, 300).height).toBe(340);
});

it('frees more room beside the map while the chat is open', () => {
  expect(cornerClearance(true, DEFAULT_CHAT_SIZE)).toBeGreaterThan(
    cornerClearance(false, DEFAULT_CHAT_SIZE) + DEFAULT_CHAT_SIZE.width / 2,
  );
});
