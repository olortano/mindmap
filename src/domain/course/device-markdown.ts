import type { Place } from './place';
import { type Block, hasText, withoutMarkup } from './sections';

const FENCE = /^\s{0,3}(?:```|~~~)/;
const TABLE_RULE = /^[\s|:-]*-[\s|:-]*$/;
/** Below the six levels of "#": a line that is bold from start to end, which many notes use. */
const BOLD_RANK = 7;

/** A mark of a list, which says nothing by itself. Only a real symbol may touch its text. */
export const BULLET = /^(?:(?:[-*+–—·o]\s+|[•‣▪◦●○■□➢➤✓]\s*)+)(?=\S)/;
export const NUMBERED = /^(?:\d{1,3}|[a-z])[.)]\s+/;

export function readMarkdown(text: string, place: Place): readonly Block[] {
  const places = [place];
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let code: string[] | null = null;
  let rows: (readonly string[])[] = [];
  /** How far each open item of the list is indented. */
  let indents: number[] = [];

  const pushLine = (line: string) => {
    if (hasText(line)) blocks.push({ kind: 'line', text: line, isApart: true, places });
  };
  const flush = () => {
    pushLine(withoutMarkup(paragraph.join(' ')));
    paragraph = [];
    if (rows.length > 0) blocks.push({ kind: 'table', rows, places });
    rows = [];
  };
  const pushHeading = (marked: string, rank: number) => {
    const title = withoutMarkup(marked);
    if (hasText(title)) blocks.push({ kind: 'heading', rank, text: title, places });
    indents = [];
  };

  for (const raw of text.split('\n')) {
    if (FENCE.test(raw)) {
      flush();
      if (code !== null) pushLine(code.filter(hasText).join('\n'));
      code = code === null ? [] : null;
      continue;
    }
    if (code !== null) {
      code.push(withoutMarkup(raw));
      continue;
    }
    const line = raw.trim().replace(/^(?:>\s?)+(?:\[![\w-]+\][+-]?)?\s*/, '');
    const [, marks, heading = ''] = /^(#{1,6})\s+(.*)$/.exec(line) ?? [];
    const underline = /^(?:(=)=*|--+)$/.exec(line);
    const bold = /^(?:\*\*|__)([^*_]{1,80})(?:\*\*|__):?$/.exec(line)?.[1];
    const isRow = line.startsWith('|');
    if (!isRow && rows.length > 0) flush();
    if (marks !== undefined) {
      flush();
      pushHeading(heading.replace(/\s#+$/, ''), marks.length);
    } else if (underline !== null && paragraph.length === 1) {
      const title = paragraph.join('');
      paragraph = [];
      pushHeading(title, underline[1] === undefined ? 2 : 1);
    } else if (bold !== undefined && paragraph.length === 0 && !/[.!?…,;]$/.test(bold)) {
      pushHeading(bold.replace(/:$/, ''), BOLD_RANK);
    } else if (line === '' || TABLE_RULE.test(line)) {
      if (!TABLE_RULE.test(line)) flush();
    } else if (isRow) {
      if (rows.length === 0) flush();
      const row = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(withoutMarkup);
      if (row.some(hasText)) rows.push(row);
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      flush();
      const indent = raw.replaceAll('\t', '    ').search(/\S/);
      indents = [...indents.filter((other) => other < indent - 1), indent];
      const number = NUMBERED.exec(line)?.[0].trim();
      // A dash under a list often ends its sentence, so it stays as the author wrote it.
      const mark = number ?? (/^[–—]/.test(line) ? '–' : '•');
      const item = line
        .replace(BULLET, '')
        .replace(number === undefined ? '' : NUMBERED, '')
        .replace(/^(?:>\s*|\[[ xX]\]\s+)/, '');
      const content = withoutMarkup(item);
      if (hasText(content)) {
        blocks.push({ kind: 'item', text: content, mark, level: indents.length - 1, places });
      }
    } else {
      paragraph.push(line);
    }
  }
  flush();
  if (code !== null) pushLine(code.filter(hasText).join('\n'));
  return blocks;
}
