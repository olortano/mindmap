export interface ChatSize {
  readonly width: number;
  readonly height: number;
}

/** The stylesheet holds the panel to the same limits when the window gets smaller. */
export const CHAT_LIMITS = {
  width: { min: 320, max: 380 },
  height: { min: 340, spaceAround: 112 },
} as const;

export const DEFAULT_CHAT_SIZE: ChatSize = { width: 380, height: 500 };

export function clampChat({ width, height }: ChatSize, windowHeight: number): ChatSize {
  const { min, max } = CHAT_LIMITS.width;
  return {
    width: clamp(width, min, max),
    height: clamp(height, CHAT_LIMITS.height.min, maxChatHeight(windowHeight)),
  };
}

export function maxChatHeight(windowHeight: number): number {
  return Math.max(CHAT_LIMITS.height.min, windowHeight - CHAT_LIMITS.height.spaceAround);
}

const CORNER_WIDTH = 80;
/** From the edge of the window to the corner and the chat, and from them to what is beside them. */
const CORNER_MARGIN = 22;
const GAP = 12;
/** The map is never closer to the edge of the window than this. */
const MAP_MARGIN = 24;

/** What the panel below the map leaves free at its end for the Professor and an open chat. */
export function cornerClearance(isChatOpen: boolean, { width }: ChatSize): number {
  return CORNER_MARGIN + (isChatOpen ? width : CORNER_WIDTH) + GAP - MAP_MARGIN;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
