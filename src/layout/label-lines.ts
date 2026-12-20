const FONT_SIZE = 14;

/**
 * Upper bounds in em for IBM Plex Sans 600; the first match counts. Greek letters and the other
 * symbols come from a system font that differs between machines, so their bounds are generous.
 */
const CHARACTER_WIDTHS: readonly (readonly [RegExp, number])[] = [
  [/[ijlł.,:;!'’()[\]·]/, 0.36],
  [/[frtI\-/]/, 0.45],
  [/[csvxyzćśźż]/, 0.55],
  [/[aegkoąęó]/, 0.58],
  [/[bdhnpquń0-9„”“?+=<>±×÷−–]/, 0.62],
  [/[A-LN-VX-ZĄĆĘŁŃÓŚŹŻ&]/, 0.74],
  [/[\p{Script=Greek}₀-₉√≤≥≠≈]/u, 0.9],
  [/[mwMW%—…]/, 0.98],
];
const SPACE_WIDTH = 0.25;
const WIDEST = 1.3;

/**
 * How many lines a map label needs at most. An estimate, because measuring text in the DOM would
 * make the layout depend on the machine. A word longer than a line is broken anywhere.
 */
export function countLabelLines(label: string, lineWidth: number): number {
  const available = lineWidth / FONT_SIZE;
  let lines = 1;
  let used = 0;
  for (const word of label.split(/[ \t\r\n]+/).filter(Boolean)) {
    const characters = Array.from(word, characterWidth);
    const width = characters.reduce((sum, next) => sum + next, 0);
    if (used > 0 && used + SPACE_WIDTH + width <= available) {
      used += SPACE_WIDTH + width;
      continue;
    }
    if (used > 0) lines += 1;
    used = 0;
    for (const character of characters) {
      if (used > 0 && used + character > available) {
        lines += 1;
        used = 0;
      }
      used += character;
    }
  }
  return lines;
}

function characterWidth(character: string): number {
  return CHARACTER_WIDTHS.find(([characters]) => characters.test(character))?.[1] ?? WIDEST;
}
