import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const PROJECT = join(import.meta.dirname, '..');
const TOKENS_FILE = 'src/app/tokens.css';
const FAINT_BORDER = '--osa-border-subtle';
/** Text that sets no background of its own can sit on any of these. */
const SURFACES = ['--osa-bg-canvas', '--osa-bg-surface', '--osa-bg-subtle'];
/** Text that inherits its color, so it can sit on any background a rule sets. */
const INHERITED_TEXT = '--osa-text-primary';
const MIN_TEXT_CONTRAST = 4.5;
const MIN_EDGE_CONTRAST = 3;
const THEMES = ['light', 'dark'] as const;

const COLOR_FUNCTION = String.raw`\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(`;
const HEX_COLOR = String.raw`#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})\b`;
const COLOR_LITERAL = new RegExp(`${HEX_COLOR}|${COLOR_FUNCTION}`, 'i');
const COLOR_PROPERTY =
  /^(?:.*-)?(?:color|background|background-image|border|border-(?:block|inline|top|right|bottom|left)(?:-start|-end)?|outline|fill|stroke|box-shadow|text-shadow|column-rule|text-decoration)$/;
const NAMED_COLOR = new RegExp(
  `(?<![\\w-])(?:${'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.replaceAll(' ', '|')})(?![\\w-])`,
  'i',
);
const INTERACTIVE_TAGS = 'button|input|select|textarea|label|summary|a';
const INTERACTIVE_SELECTOR = new RegExp(
  String.raw`(?<![\w.#-])(?:${INTERACTIVE_TAGS})(?![\w-])|:(?:hover|active|focus)|\[(?:role|aria-pressed|data-(?:action|rating|theme-choice|subject-id|topic-id|node-id|map-node|hit-))`,
);

interface Declaration {
  readonly file: string;
  readonly line: number;
  readonly selector: string;
  readonly property: string;
  readonly value: string;
}

type Rule = readonly [Declaration, ...Declaration[]];
type Color = readonly [red: number, green: number, blue: number];
type Token = Readonly<Record<(typeof THEMES)[number], Color>>;

/** Blanks comments but keeps their line breaks, so reported line numbers stay right. */
const withoutComments = (source: string, pattern: RegExp): string =>
  source.replace(pattern, (comment) => comment.replace(/[^\n]/g, ' '));

const lineAt = (source: string, index: number): number => source.slice(0, index).split('\n').length;

/** Splits a stylesheet into rules; a nested rule's selector includes the ones around it. */
function parseRules(file: string, css: string): Rule[] {
  const source = withoutComments(css, /\/\*[\s\S]*?\*\//g);
  const rules: Rule[] = [];
  const open: { selector: string; declarations: Declaration[] }[] = [];
  let text = '';
  let quote = '';

  const endDeclaration = (index: number) => {
    const [, property, value] = /^\s*([\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(text) ?? [];
    const rule = open.at(-1);
    if (rule && property && value) {
      const line = lineAt(source, index - text.trimStart().length);
      rule.declarations.push({ file, line, selector: rule.selector, property, value });
    }
    text = '';
  };

  for (const [index, character] of [...source].entries()) {
    if (quote !== '') {
      if (character === quote) quote = '';
      text += character;
    } else if (character === '"' || character === "'") {
      quote = character;
      text += character;
    } else if (character === '{') {
      const selector = `${open.at(-1)?.selector ?? ''} ${text}`.trim().replace(/\s+/g, ' ');
      open.push({ selector, declarations: [] });
      text = '';
    } else if (character === ';') {
      endDeclaration(index);
    } else if (character === '}') {
      endDeclaration(index);
      const [first, ...rest] = open.pop()?.declarations ?? [];
      if (first) rules.push([first, ...rest]);
    } else {
      text += character;
    }
  }
  return rules;
}

const tokensIn = (value: string): string[] =>
  [...value.matchAll(/var\(\s*(--[\w-]+)/g)].flatMap((match) => match[1] ?? []);

const at = ({ file, line, selector }: Declaration): string => `${file}:${line} (${selector})`;

function findLiteralColors(rules: readonly Rule[], scripts: ReadonlyMap<string, string>): string[] {
  const fix = `Fix: use var(--osa-…) and define the color in ${TOKENS_FILE} for both themes.`;
  const problems: string[] = [];
  for (const declaration of rules.flat()) {
    const { file, property, value } = declaration;
    if (file === TOKENS_FILE) continue;
    const literal =
      COLOR_LITERAL.exec(value) ??
      (COLOR_PROPERTY.test(property) ? NAMED_COLOR.exec(value.replace(/var\([^)]*\)/g, '')) : null);
    if (literal) {
      problems.push(`Color literal "${literal[0]}" at ${at(declaration)}. ${fix}`);
    }
  }
  const namedInScript = new RegExp(
    String.raw`\b(?:\w*[cC]olor|background|border\w*|outline|fill|stroke|boxShadow)\s*[:=]\s*\{?\s*['"\x60][^'"\x60]*${NAMED_COLOR.source}`,
    'gi',
  );
  for (const [file, source] of scripts) {
    const literals = [
      ...source.matchAll(new RegExp(COLOR_LITERAL, 'gi')),
      ...source.matchAll(namedInScript),
    ];
    for (const literal of literals) {
      const line = lineAt(source, literal.index);
      problems.push(`Color literal "${literal[0]}" at ${file}:${line}. ${fix}`);
    }
  }
  return problems;
}

function findTokenProblems(rules: readonly Rule[], scripts: ReadonlyMap<string, string>): string[] {
  const problems: string[] = [];
  const defined = new Set<string>();
  for (const declaration of rules.flat()) {
    const { file, property } = declaration;
    if (!property.startsWith('--')) continue;
    defined.add(property);
    if (!property.startsWith('--osa-')) {
      const name = `--osa-${property.slice(2)}`;
      problems.push(
        `Custom property ${property} at ${at(declaration)} lacks the prefix. Fix: rename it to ${name}.`,
      );
    }
    if (file !== TOKENS_FILE) {
      problems.push(
        `Custom property ${property} is defined at ${at(declaration)}. Fix: move it to ${TOKENS_FILE}, the only place for tokens.`,
      );
    }
  }
  const used = [
    ...rules.flat().map(({ file, line, value }) => ({ place: `${file}:${line}`, value })),
    ...[...scripts].map(([place, value]) => ({ place, value })),
  ];
  for (const { place, value } of used) {
    for (const name of tokensIn(value)) {
      if (defined.has(name)) continue;
      problems.push(
        `Undefined token ${name} at ${place}. Fix: correct the name, or define it in ${TOKENS_FILE}.`,
      );
    }
  }
  return problems;
}

function readColorTokens(rules: readonly Rule[]): Map<string, Token> {
  const tokens = new Map<string, Token>();
  for (const { file, property, value } of rules.flat()) {
    const [, light, dark] =
      /^light-dark\(\s*#([\da-f]{6})\s*,\s*#([\da-f]{6})\s*\)$/i.exec(value) ?? [];
    if (file === TOKENS_FILE && light && dark) {
      tokens.set(property, { light: parseHex(light), dark: parseHex(dark) });
    }
  }
  return tokens;
}

function parseHex(hex: string): Color {
  const channel = (start: number) => Number.parseInt(hex.slice(start, start + 2), 16) / 255;
  return [channel(0), channel(2), channel(4)];
}

/** WCAG 2.1 contrast ratio, from 1 to 21. */
function contrast(a: Color, b: Color): number {
  const [darker = 0, lighter = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (lighter + 0.05) / (darker + 0.05);
}

function luminance(color: Color): number {
  const [red, green, blue] = color.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Reads the color pairs out of the rules themselves, so a new rule is covered without a list. */
function findLowContrast(rules: readonly Rule[], tokens: ReadonlyMap<string, Token>): string[] {
  /** One bad pair is one problem, however many rules use it. */
  const problems = new Map<string, string>();
  const require = (front: string, back: string, minimum: number, where: Declaration) => {
    const [a, b] = [tokens.get(front), tokens.get(back)];
    for (const theme of THEMES) {
      if (a === undefined || b === undefined) continue;
      const ratio = contrast(a[theme], b[theme]);
      if (ratio >= minimum) continue;
      const pair = `${front} ${back} ${theme}`;
      if (problems.has(pair)) continue;
      problems.set(
        pair,
        `Contrast of ${front} on ${back} is ${ratio.toFixed(2)} in the ${theme} theme, below ${minimum}; used at ${at(where)}. Fix: change the ${theme} value of one of them in ${TOKENS_FILE}, or use another token here.`,
      );
    }
  };

  for (const name of [...SURFACES, INHERITED_TEXT]) {
    if (tokens.has(name)) continue;
    problems.set(
      name,
      `Color token ${name} is missing. Fix: define it in ${TOKENS_FILE} as light-dark(#rrggbb, #rrggbb).`,
    );
  }
  for (const rule of rules) {
    const colorOf = (pattern: RegExp) =>
      rule.flatMap(({ property, value }) => (pattern.test(property) ? tokensIn(value) : []))[0];
    const background = colorOf(/^background(?:-color)?$/);
    const text = colorOf(/^color$/);
    if (text) {
      for (const back of background ? [background] : SURFACES) {
        require(text, back, MIN_TEXT_CONTRAST, rule[0]);
      }
    } else if (background) {
      require(INHERITED_TEXT, background, MIN_TEXT_CONTRAST, rule[0]);
    }
    for (const edge of rule.filter(({ property }) => /^(?:border|outline)/.test(property))) {
      for (const name of tokensIn(edge.value)) {
        if (name === FAINT_BORDER || !tokens.has(name)) continue;
        for (const back of SURFACES) require(name, back, MIN_EDGE_CONTRAST, edge);
      }
    }
  }
  return [...problems.values()];
}

function findFaintControls(rules: readonly Rule[], scripts: ReadonlyMap<string, string>): string[] {
  const classes = new Set([...scripts.values()].flatMap(interactiveClasses));
  const isInteractive = (selector: string) =>
    INTERACTIVE_SELECTOR.test(selector) ||
    [...selector.matchAll(/\.([\w-]+)/g)].some(([, name]) => name && classes.has(name));
  return rules
    .flat()
    .filter(
      ({ selector, value }) => tokensIn(value).includes(FAINT_BORDER) && isInteractive(selector),
    )
    .map(
      (declaration) =>
        `${FAINT_BORDER} styles a control at ${at(declaration)}; it is too faint to show where the control ends. Fix: use var(--osa-border-default).`,
    );
}

function interactiveClasses(source: string): string[] {
  const starts = source.matchAll(new RegExp(`<(?:${INTERACTIVE_TAGS})(?=[\\s>])`, 'g'));
  return [...starts].flatMap(({ index }) => {
    const className = /className=(?:"([^"]*)"|\{([^}]*)\})/.exec(openingTag(source.slice(index)));
    return (className?.[1] ?? className?.[2] ?? '').match(/[a-z][\w-]*/gi) ?? [];
  });
}

/** Cuts at the `>` that ends the tag, which is the first one outside `{…}`. */
function openingTag(source: string): string {
  let depth = 0;
  for (const [index, character] of [...source].entries()) {
    if (character === '{') depth += 1;
    else if (character === '}') depth -= 1;
    else if (character === '>' && depth === 0) return source.slice(0, index);
  }
  return source;
}

const files = readdirSync(join(PROJECT, 'src/app'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(PROJECT, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
  .concat('src/main.tsx');
const read = (file: string) => readFileSync(join(PROJECT, file), 'utf8');

const rules = files
  .filter((file) => file.endsWith('.css'))
  .flatMap((file) => parseRules(file, read(file)));
const scripts = new Map(
  files
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => [file, withoutComments(read(file), /\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g)]),
);
const tokens = readColorTokens(rules);

const problems = [
  ...findLiteralColors(rules, scripts),
  ...findTokenProblems(rules, scripts),
  ...findLowContrast(rules, tokens),
  ...findFaintControls(rules, scripts),
];
for (const problem of problems) {
  console.error(`theme: ${problem}`);
}
if (problems.length > 0) {
  process.exitCode = 1;
} else {
  console.log(`theme: ${tokens.size} color tokens are used correctly in both themes`);
}
