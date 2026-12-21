import { isRecord } from '../domain/decoding/decoder';
import type { Finding } from '../domain/kb-contrib/finding';
import type { KbFile } from '../domain/kb-contrib/kb-file';

const starter = import.meta.glob<string>('../kb/starter/**/*.json', {
  eager: true,
  query: '?raw',
  import: 'default',
});

/** The starter knowledge base as it lies in olortano/mindmap-kb, which accepts it. */
export const starterFiles: readonly KbFile[] = Object.entries(starter).map(([path, text]) => ({
  path: path.replace('../kb/starter/', 'subjects/'),
  text,
}));

type Change = (files: readonly KbFile[]) => readonly KbFile[];

/** One mistake in otherwise good files. Exactly one gate must refuse it. */
export interface KbDefect {
  readonly name: string;
  readonly gate: Finding['gate'];
  readonly code: Finding['code'];
  readonly path: string;
  readonly change: Change;
  /** Set when the CI of mindmap-kb lets the files pass, or cannot be given them. */
  readonly whyOnlyHere?: string;
}

const FOLDER = 'subjects/statistics';
const TOPIC = `${FOLDER}/topics/confidence-intervals.json`;
const EXERCISE = `${FOLDER}/exercises/combined-mean.json`;
const GLOSSARY = `${FOLDER}/glossary.json`;
const MAP = `${FOLDER}/subject.json`;
const EMAIL = 'jan.testowy@example.com';

const add =
  (path: string, text: string): Change =>
  (files) => [...files, { path, text }];

const rewrite =
  (path: string, change: (text: string) => string): Change =>
  (files) =>
    files.map((file) => (file.path === path ? { path, text: change(file.text) } : file));

/** Changes the value at `keys`, such as `mindMap.nodes.2.id`. Undefined removes the field. */
const edit = (path: string, keys: string, change: (value: unknown) => unknown): Change =>
  rewrite(path, (text) => JSON.stringify(changed(JSON.parse(text), keys.split('.'), change)));

const set = (path: string, keys: string, value: unknown) => edit(path, keys, () => value);

const push = (path: string, keys: string, ...items: readonly unknown[]) =>
  edit(path, keys, (list) => [...(Array.isArray(list) ? list : []), ...items]);

function changed(
  target: unknown,
  [key, ...rest]: readonly string[],
  change: (value: unknown) => unknown,
): unknown {
  if (key === undefined) return change(target);
  if (Array.isArray(target)) {
    return target.map((item, index) => (`${index}` === key ? changed(item, rest, change) : item));
  }
  if (!isRecord(target)) throw new Error(`There is no field ${key} to change.`);
  return { ...target, [key]: changed(target[key], rest, change) };
}

const node = (id: string, parentId: string | null) => ({ id, label: { pl: id, en: id }, parentId });

const range = (name: string, type: string, min: number, max: number, step: number) => ({
  name,
  type,
  min,
  max,
  step,
  unit: '1',
});

function formula(source: string, ...parameters: readonly ReturnType<typeof range>[]): Change {
  const withSource = set(EXERCISE, 'answer.formula', source);
  if (parameters.length === 0) return withSource;
  const prompt = parameters.map(({ name }) => `{{${name}}}`).join(' ');
  return (files) =>
    set(EXERCISE, 'prompt', { pl: prompt, en: prompt })(
      set(EXERCISE, 'parameters', parameters)(withSource(files)),
    );
}

type Row = readonly [name: string, code: Finding['code'], path: string, change: Change];

const schemaDefects: readonly Row[] = [
  ['invalid JSON', 'not-json', '', rewrite(TOPIC, () => '{')],
  ['a byte order mark', 'not-json', '', rewrite(TOPIC, (text) => `\uFEFF${text}`)],
  ['JSON null', 'missing', '', rewrite(TOPIC, () => 'null')],
  ['schemaVersion 2', 'unsupported-version', 'schemaVersion', set(TOPIC, 'schemaVersion', 2)],
  ['no schemaVersion', 'missing', 'schemaVersion', set(GLOSSARY, 'schemaVersion', undefined)],
  ['unknown field', 'unknown-field', '', set(TOPIC, 'author', 'x')],
  ['unknown nested field', 'unknown-field', 'sourceRef', set(TOPIC, 'sourceRef.page', 1)],
  ['topic without sourceRef', 'missing', 'sourceRef', set(TOPIC, 'sourceRef', undefined)],
  [
    'glossary term without sourceRef',
    'missing',
    'terms[0].sourceRef',
    set(GLOSSARY, 'terms.0.sourceRef', undefined),
  ],
  ['exercise without sourceRef', 'missing', 'sourceRef', set(EXERCISE, 'sourceRef', undefined)],
  ['unknown source type', 'unknown-option', 'sourceRef.type', set(TOPIC, 'sourceRef.type', 'book')],
  ...[
    '',
    ' \n ',
    'todo: find the source',
    'TODO',
    'TBD',
    'fixme later',
    'slides',
    'Based on lecture_slides, week 3',
    'Na podstawie SLAJDÓW z wykładu',
    'Week 3 PPTX',
  ].map(
    (note): Row => [
      `source note ${JSON.stringify(note)}`,
      'bad-source',
      'sourceRef.note',
      set(TOPIC, 'sourceRef.note', note),
    ],
  ),
  ['http:// link', 'bad-url', 'sourceRef.url', set(TOPIC, 'sourceRef.url', 'http://example.com')],
  [
    'link of 2049 characters',
    'too-long',
    'sourceRef.url',
    set(TOPIC, 'sourceRef.url', `https://example.com/${'x'.repeat(2029)}`),
  ],
  ['no English text', 'missing', 'title.en', set(TOPIC, 'title.en', undefined)],
  ['blank Polish text', 'blank', 'body.pl', set(TOPIC, 'body.pl', ' \n')],
  ['number in place of a text', 'wrong-type', 'title.pl', set(TOPIC, 'title.pl', 7)],
  ['id with a capital', 'bad-id', 'terms[0].id', set(GLOSSARY, 'terms.0.id', 'Median')],
  ['id of 65 characters', 'too-long', 'terms[0].id', set(GLOSSARY, 'terms.0.id', 'x'.repeat(65))],
  ['id that is not the file name', 'id-not-file-name', 'id', set(TOPIC, 'id', 'other')],
  ['id that is not the folder name', 'id-not-file-name', 'id', set(MAP, 'id', 'other')],
  ['no subject.json', 'missing', '', (files) => files.filter(({ path }) => path !== MAP)],
  ['JSON in another folder', 'unexpected-location', '', add(`${FOLDER}/notes/x.json`, '{}')],
  ['upper-case .JSON', 'unexpected-location', '', add(`${FOLDER}/topics/x.JSON`, '{}')],
  ['two topics with one id', 'duplicate', 'id', set(TOPIC, 'id', 'hypothesis-testing')],
  ['glossary term twice', 'duplicate', 'terms[1].id', set(GLOSSARY, 'terms.1.id', 'median')],
  ['empty glossary', 'empty-list', 'terms', set(GLOSSARY, 'terms', [])],
  [
    'unknown glossary term',
    'unknown-reference',
    'glossaryIds[4]',
    push(TOPIC, 'glossaryIds', 'nope'),
  ],
  [
    'glossary term listed twice',
    'duplicate',
    'glossaryIds[4]',
    push(TOPIC, 'glossaryIds', 'standard-error'),
  ],
  ['unknown topic', 'unknown-reference', 'topicId', set(EXERCISE, 'topicId', 'nope')],
  [
    'map point with an unknown topic',
    'unknown-reference',
    'mindMap.nodes[2].topicId',
    set(MAP, 'mindMap.nodes.2.topicId', 'nope'),
  ],
  [
    'map point with an unknown parent',
    'unknown-reference',
    'mindMap.nodes[2].parentId',
    set(MAP, 'mindMap.nodes.2.parentId', 'nope'),
  ],
  [
    'map point twice',
    'duplicate',
    'mindMap.nodes[51].id',
    push(MAP, 'mindMap.nodes', node('spread', 'statistics-root')),
  ],
  [
    'second root',
    'not-one-root',
    'mindMap.nodes',
    push(MAP, 'mindMap.nodes', node('second', null)),
  ],
  ['no root', 'not-one-root', 'mindMap.nodes', set(MAP, 'mindMap.nodes.0.parentId', 'spread')],
  [
    'map points in a circle',
    'own-ancestor',
    'mindMap.nodes[52].parentId',
    push(MAP, 'mindMap.nodes', node('a', 'b'), node('b', 'a')),
  ],
  ['empty map', 'empty-list', 'mindMap.nodes', set(MAP, 'mindMap.nodes', [])],
  [
    'number missing in the English prompt',
    'missing-placeholder',
    'prompt.en',
    edit(EXERCISE, 'prompt.en', (text) => String(text).replace('{{n1}}', 'ten')),
  ],
  [
    'undeclared number in the prompt',
    'undeclared-placeholder',
    'prompt.pl',
    edit(EXERCISE, 'prompt.pl', (text) => `${text} {{x}}`),
  ],
  [
    'malformed placeholder',
    'malformed-placeholder',
    'prompt.pl',
    edit(EXERCISE, 'prompt.pl', (text) => `${text} {{ n1 }}`),
  ],
  [
    'placeholder in the title',
    'placeholder-in-title',
    'title.en',
    set(EXERCISE, 'title.en', 'Mean of {{n1}}'),
  ],
  [
    'parameter twice',
    'duplicate',
    'parameters[4].name',
    push(EXERCISE, 'parameters', range('n1', 'int', 1, 5, 1)),
  ],
  [
    'parameter named like a function',
    'reserved-name',
    'parameters[0].name',
    formula('2 * sqrt', range('sqrt', 'int', 1, 5, 1)),
  ],
  [
    'parameter name with a dash',
    'bad-name',
    'parameters[0].name',
    set(EXERCISE, 'parameters.0.name', 'n-1'),
  ],
  ['no parameters', 'empty-list', 'parameters', set(EXERCISE, 'parameters', [])],
  [
    'seven parameters',
    'too-many',
    'parameters',
    push(EXERCISE, 'parameters', ...['a', 'b', 'c'].map((name) => range(name, 'int', 1, 5, 1))),
  ],
  [
    'unknown parameter type',
    'unknown-option',
    'parameters[0].type',
    set(EXERCISE, 'parameters.0.type', 'text'),
  ],
  [
    'number not written yet',
    'missing',
    'parameters[0].min',
    set(EXERCISE, 'parameters.0.min', null),
  ],
  [
    'min above max',
    'max-not-above-min',
    'parameters[0].max',
    set(EXERCISE, 'parameters.0.min', 90),
  ],
  [
    'step that misses max',
    'step-misses-max',
    'parameters[0].step',
    set(EXERCISE, 'parameters.0.step', 7),
  ],
  [
    'fractional step of an int',
    'not-integer',
    'parameters[0].step',
    set(EXERCISE, 'parameters.0.step', 0.5),
  ],
  ['step 0', 'not-positive', 'parameters[1].step', set(EXERCISE, 'parameters.1.step', 0)],
  [
    'tolerance 0',
    'not-positive',
    'answer.tolerance.value',
    set(EXERCISE, 'answer.tolerance.value', 0),
  ],
  [
    'relative tolerance 1',
    'tolerance-too-large',
    'answer.tolerance.value',
    set(EXERCISE, 'answer.tolerance.value', 1),
  ],
  ['blank formula', 'blank', 'answer.formula', formula(' ')],
  [
    'formula of 501 characters',
    'too-long',
    'answer.formula',
    formula(`n1${'+1'.repeat(250)}`.slice(0, 501)),
  ],
];

const FORMULA = 'answer.formula';
const formulaDefects: readonly Row[] = [
  ['unfinished formula', 'syntax', FORMULA, formula('n1 * m1 / n2 * m2 +')],
  ['implicit multiplication', 'syntax', FORMULA, formula('2n1 * m1 / n2 * m2')],
  ['JavaScript', 'syntax', FORMULA, formula('n1 * m1 / n2 * m2; process.exit()')],
  ['unknown function', 'unknown-function', FORMULA, formula('constructor(n1) * m1 / n2 * m2')],
  ['two arguments for one', 'wrong-arity', FORMULA, formula('sqrt(n1, m1) / n2 * m2')],
  ['number too large', 'not-finite', FORMULA, formula('n1 * m1 * n2 * m2 * 1e999')],
  ['undeclared parameter', 'unknown-name', FORMULA, formula('n1 * m1 / n2 * m2 + g')],
  ['unused parameter', 'unused-parameter', 'parameters[3]', formula('n1 * m1 / n2')],
  ['root of a negative number', 'not-finite', FORMULA, formula('sqrt(n1 - n2) * m1 * m2')],
  ['infinite result', 'not-finite', FORMULA, formula('exp(n1 * m1 * n2) * m2')],
  [
    'division by zero hidden by another division',
    'division-by-zero',
    FORMULA,
    formula('1 / (1 / x)', range('x', 'int', 0, 4, 1)),
  ],
  [
    'zero only at min and max of two parameters',
    'division-by-zero',
    FORMULA,
    formula('1 / (a + b)', range('a', 'int', -5, 1, 1), range('b', 'int', -1, 5, 1)),
  ],
  [
    'zero at a decimal middle',
    'division-by-zero',
    FORMULA,
    formula('1 / (x - 0.3)', range('x', 'float', 0, 0.6, 0.1)),
  ],
  [
    'zero only in a drawn value',
    'division-by-zero',
    FORMULA,
    formula('1 / (x - 1)', range('x', 'int', 0, 4, 1)),
  ],
  [
    'last step a little above max',
    'not-finite',
    FORMULA,
    formula('sqrt(0.2999999999 - x)', range('x', 'float', 0, 0.2999999999, 0.1)),
  ],
];

const body = (text: string) => set(TOPIC, 'body.en', text);
const privacyDefects: readonly Row[] = [
  ['email', 'email', 'body.en', body(`Questions: ${EMAIL}`)],
  ['phone', 'phone', 'body.en', body('Call 600 100 200.')],
  ['lecturer name', 'lecturer', 'body.en', body('Zajęcia prowadzący: dr hab. Jan Testowy')],
  [
    'email with an escaped @',
    'email',
    'title.en',
    rewrite(TOPIC, (text) => text.replace('Confidence intervals', 'jan.testowy\\u0040example.com')),
  ],
  [
    'email in a field that JSON.parse drops',
    'email',
    '',
    rewrite(TOPIC, (text) => text.replace('{', `{"id": "${EMAIL}",`)),
  ],
  ['phone as a number', 'phone', '', formula('x', range('x', 'int', 600100200, 600100300, 100))],
  ['email in Markdown', 'email', '', add('README.md', `# Title\n\nWrite to ${EMAIL}\n`)],
  ['email in a file name', 'email', '', add(`${EMAIL}.md`, 'text')],
];

const textOnlyDefects: readonly Row[] = [
  ...['deck.pptx', 'notes.doc', 'data.xlsx', 'SCAN.PDF', 'a.png', 'a.svg', 'a.zip', 'a.bin'].map(
    (name): Row => [name, 'forbidden-format', '', add(name, 'x')],
  ),
  [
    'binary next to the topics',
    'forbidden-format',
    '',
    add(`${FOLDER}/topics/scan.pdf`, '%PDF-1.7'),
  ],
  ['no extension', 'forbidden-format', '', add('notes', 'x')],
  ['Markdown next to content', 'forbidden-format', '', add(`${FOLDER}/notes.md`, 'text')],
  ['PDF renamed to .md', 'renamed-pdf', '', add('a.md', '%PDF-1.4\n')],
  ['binary bytes in a text', 'control-character', '', add('a.md', 'a\0b')],
  ['JSON over 256 KB', 'too-large', '', add('a.json', `"${'x'.repeat(256 * 1024)}"`)],
  ['JSON over 256 KB in bytes', 'too-large', '', add('a.json', `"${'ż'.repeat(128 * 1024)}"`)],
  ['image as a data: link', 'embedded-file', 'body.en', body('See data:image/png;base64,AAAA')],
];

const inGate =
  (gate: Finding['gate']) =>
  ([name, code, path, change]: Row): KbDefect => ({ name, gate, code, path, change });

const onlyHere: readonly KbDefect[] = [
  {
    name: 'one path twice',
    gate: 1,
    code: 'duplicate',
    path: '',
    change: (files) => [...files, ...files.filter(({ path }) => path === TOPIC)],
    whyOnlyHere: 'A folder cannot hold two files with one name.',
  },
  {
    name: 'API key',
    gate: 3,
    code: 'secret',
    path: 'body.en',
    change: body('My key is sk-sentinel-4f9a1c7e00aa'),
    whyOnlyHere: 'mindmap-kb does not look for keys.',
  },
  {
    name: 'half of a surrogate pair',
    gate: 4,
    code: 'not-utf8',
    path: '',
    change: add('a.md', 'a\uD800b'),
    whyOnlyHere: 'Writing the file replaces it with U+FFFD.',
  },
];

export const kbDefects: readonly KbDefect[] = [
  ...schemaDefects.map(inGate(1)),
  ...formulaDefects.map(inGate(2)),
  ...privacyDefects.map(inGate(3)),
  ...textOnlyDefects.map(inGate(4)),
  ...onlyHere,
];

export const personalData: readonly (readonly ['email' | 'phone' | 'lecturer', string])[] = [
  ['email', 'jan.testowy@uczelnia.example.pl'],
  ['email', 'jan\uFF20example.com'],
  ['email', 'jan (at) example (dot) com'],
  ['email', 'jan[małpa]example.pl'],
  ['email', 'jan\u200B@example.com'],
  ['phone', '+48 600 100 200'],
  ['phone', '+48600100200'],
  ['phone', '0048 600 100 200'],
  ['phone', '600-100-200'],
  ['phone', '600100200'],
  ['phone', '600\u00A0100\u00A0200'],
  ['phone', '22 600 10 20'],
  ['phone', '(22) 600 10 20'],
  ['phone', 'tel. 6001002'],
  ['phone', '+44 20 7946 0958'],
  ['phone', '+1 (555) 010-0199'],
  ['phone', '555-010-0199'],
  ['lecturer', 'dr Jan Testowy'],
  ['lecturer', 'dr. Testowy'],
  ['lecturer', 'dr\u00A0Jan Testowy'],
  ['lecturer', 'dr hab. Jan Testowy'],
  ['lecturer', 'Prof. dr hab. inż. Jan Testowy'],
  ['lecturer', 'dr hab. n. med. Jan Testowy'],
  ['lecturer', 'mgr Anna Testowa-Nowa'],
  ['lecturer', 'MGR INŻ. JAN TESTOWY'],
  ['lecturer', 'inż.Jan Testowy'],
  ['lecturer', 'prof. J. Testowy'],
  ['lecturer', 'prowadzący: Jan Testowy'],
  ['lecturer', 'Prowadząca zajęcia – Anna Testowa'],
  ['lecturer', 'Prowadzący Jan Testowy'],
  ['lecturer', 'wykładowca: Testowy'],
  ['lecturer', 'Wykładowca:\nJan Testowy'],
  ['lecturer', 'Lecturer: Jan Testowy'],
  ['lecturer', 'prof. Stefan Testowy'],
  ['lecturer', 'dr Banach'],
  ['lecturer', 'Δv = 2 m/s, dr Jan Testowy'],
];

/** Constants, citations, formulas and people from history. */
export const harmlessTexts: readonly string[] = [
  'Prędkość światła wynosi 299 792 458 m/s.',
  'Elektrownia ma moc 600 000 000 W.',
  'Populacja: 1 600 100 200 osób',
  'N = 6.02214076e23, k = 0.001234567890, q = +1.602176634',
  'ISBN 978-83-01-12345-6, s. 120-135',
  'https://doi.org/10.1000/600100200',
  'x+123456789012',
  'Kod binarny: 0010110101 oraz 0011 0101 1100 1010',
  'Tytuł zawodowy MGR INŻ. nadaje uczelnia',
  'pnpm@12.30.1 and actions/checkout@v7',
  's(t) = sin(at) dt. Koniec',
  'prof. Albert Einstein, dr Feynman, prof. S. Banach',
  'prof. Maria Skłodowska-Curie',
  'W = ∫ F dr. Praca jest skalarem.',
  'dV = 4πr² dr. Objętość rośnie.',
  'Inżynieria Środowiska i Drgania',
  'Wykładowca prowadzi zajęcia. Student słucha.',
  'Halliday, Resnick, Walker, Fundamentals of Physics',
];
