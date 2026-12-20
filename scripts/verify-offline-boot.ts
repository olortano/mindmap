/**
 * Drives the real desktop app with the network cut off and checks what a user would see: the first
 * start, a study session, moving all data to an empty install, a restart, and the layout of every
 * screen. Writes screenshots, the exported files and report.json to artifacts/offline-boot/.
 * macOS only.
 *
 * How the network is off without touching the machine's connection:
 * - the app process runs in a kernel sandbox that denies every socket;
 * - WebKit fetches in a separate system process, so its traffic is routed to a local trap that
 *   refuses and records each request. A canary window proves the trap sees WebKit traffic.
 */
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

const PROJECT = join(import.meta.dirname, '..');
const ARTIFACTS = join(PROJECT, 'artifacts/offline-boot');
const BINARY = join(PROJECT, 'src-tauri/target/debug/mindmap');
/** Separate from the real app, so a check never reads or deletes the user's data. */
const IDENTIFIER = 'io.github.olortano.mindmap.verify';
const APP_DATA = join(homedir(), 'Library/Application Support', IDENTIFIER);
const TRAP_PORT = 47811;
const CANARY_HOST = 'offline-canary.invalid';
const NO_NETWORK =
  '(version 1)(allow default)(deny network-outbound (remote ip))(deny network-inbound (local ip))(deny network-bind (local ip))';
const TIMEOUT_MS = 20_000;

const LOCALES = ['pl', 'en'] as const;
type Locale = (typeof LOCALES)[number];
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];
type Screen = 'subjects' | 'topics' | 'study' | 'data';

interface Layout {
  readonly width: number;
  readonly height: number;
  readonly theme: Theme;
  readonly locale: Locale;
}

/** Each screen is audited in all of these and photographed in those wider than the minimum. */
const MIN_WIDTH = 960;
const LAYOUTS: readonly Layout[] = [
  [1280, 800] as const,
  [1440, 900] as const,
  [MIN_WIDTH, 640] as const,
].flatMap(([width, height]) =>
  THEMES.flatMap((theme) => LOCALES.map((locale) => ({ width, height, theme, locale }))),
);

/** Ratings for the first topics of the first subject, and the badge each topic must end with. */
const STUDY_PLAN = [
  { topic: 0, ratings: ['good', 'hard', 'easy'], state: 'mastered' },
  { topic: 1, ratings: ['again'], state: 'weak' },
] as const;

const CHOICES = [
  {
    setting: 'locale',
    options: LOCALES,
    button: (option: string) => `button[lang="${option}"]`,
    applied: 'document.documentElement.lang',
  },
  {
    setting: 'theme',
    options: THEMES,
    button: (option: string) => `button[data-theme-choice="${option}"]`,
    applied: 'document.documentElement.dataset.theme',
  },
] as const;

type LocalizedText = Record<Locale, string>;
interface StarterSubject {
  readonly id: string;
  readonly title: LocalizedText;
  readonly topicCount: number;
}

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const STARTER_KB = join(PROJECT, 'src/kb/starter');
const STARTER_SUBJECTS: readonly StarterSubject[] = readdirSync(STARTER_KB, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => ({
    ...readJson(join(STARTER_KB, name, 'subject.json')),
    topicCount: readdirSync(join(STARTER_KB, name, 'topics')).length,
  }));

const checks: { name: string; passed: boolean; detail: string }[] = [];

function check(name: string, passed: boolean, detail: string): void {
  checks.push({ name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
}

/** Reports one claim about many places. Lists the places only when the claim is false. */
function checkAll(name: string, checkedCount: string, problems: readonly string[]): void {
  const shown = problems.slice(0, 20).map((problem) => `\n        ${problem}`);
  const more =
    problems.length > shown.length ? `\n        and ${problems.length - shown.length} more` : '';
  const passed = problems.length === 0;
  check(
    name,
    passed,
    passed ? checkedCount : `${problems.length} problems${shown.join('')}${more}`,
  );
}

function build(): void {
  const config = JSON.parse(readFileSync(join(PROJECT, 'src-tauri/tauri.conf.json'), 'utf8'));
  const proxyUrl = `http://127.0.0.1:${TRAP_PORT}`;
  const overlay = {
    identifier: IDENTIFIER,
    app: { windows: config.app.windows.map((window: object) => ({ ...window, proxyUrl })) },
  };
  const result = spawnSync(
    'pnpm',
    ['tauri', 'build', '--debug', '--no-bundle', '--features', 'verify'].concat(
      '--config',
      JSON.stringify(overlay),
    ),
    { cwd: PROJECT, stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error(`The app did not build (exit ${result.status})`);
}

async function startTrap(requests: string[]): Promise<Server> {
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (data) => {
      requests.push(data.toString('latin1').split('\r\n')[0] ?? '');
      socket.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(TRAP_PORT, '127.0.0.1', resolve);
  });
  return server;
}

/** Sends commands to src-tauri/src/verify.rs, one at a time. */
class App {
  readonly process: ChildProcessWithoutNullStreams;
  readonly replies: AsyncIterator<string>;
  stderr = '';

  /** `savePath` is what the user picks in the save dialog. With null they cancel it. */
  constructor(savePath: string | null) {
    const { MINDMAP_VERIFY_SAVE_PATH: _, ...env } = process.env;
    this.process = spawn('/usr/bin/sandbox-exec', ['-p', NO_NETWORK, BINARY], {
      env: savePath === null ? env : { ...env, MINDMAP_VERIFY_SAVE_PATH: savePath },
    });
    this.process.stderr.on('data', (data) => {
      this.stderr += data;
    });
    this.replies = createInterface({ input: this.process.stdout })[Symbol.asyncIterator]();
  }

  async send(command: object) {
    this.process.stdin.write(`${JSON.stringify(command)}\n`);
    const reply = await Promise.race([
      this.replies.next(),
      sleep(TIMEOUT_MS, null, { ref: false }),
    ]);
    if (reply === null) throw new Error(`No reply to ${JSON.stringify(command)}`);
    if (reply.done) throw new Error(`The app quit early. stderr:\n${this.stderr}`);
    const message = JSON.parse(reply.value);
    if ('error' in message) throw new Error(message.error);
    return message.ok;
  }

  evaluate<T>(script: string): Promise<T> {
    return this.send({ command: 'eval', script });
  }

  async click(selector: string): Promise<void> {
    const click = `(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      element?.click();
      return element !== null;
    })()`;
    await waitFor(`${selector} to appear`, () => this.evaluate<boolean>(click), Boolean);
  }

  async waitForScreen(screen: Screen): Promise<void> {
    await this.waitForValue("document.querySelector('main')?.dataset.screen", screen);
  }

  async waitForValue(script: string, expected: unknown): Promise<void> {
    await waitFor(
      `${script} to be ${JSON.stringify(expected)}`,
      () => this.evaluate(script),
      (value) => isDeepStrictEqual(value, expected),
    );
  }

  async quit(): Promise<number | null> {
    const exited = new Promise<number | null>((resolve) => this.process.once('exit', resolve));
    this.process.stdin.end();
    return Promise.race([exited, sleep(TIMEOUT_MS, null, { ref: false })]);
  }
}

/** Starts the app, runs `steps`, and checks that the whole run was free of errors. */
async function runApp<T>(
  name: string,
  savePath: string | null,
  steps: (app: App) => Promise<T>,
): Promise<T> {
  const app = new App(savePath);
  try {
    await app.waitForScreen('subjects');
    const result = await steps(app);
    const errors = await app.evaluate<string[]>('window.__pageErrors');
    check(`${name}: no console errors`, errors.length === 0, JSON.stringify(errors));
    const exitCode = await app.quit();
    check(`${name}: app quits cleanly`, exitCode === 0, `exit ${exitCode}`);
    check(`${name}: no Rust errors`, app.stderr === '', JSON.stringify(app.stderr));
    return result;
  } finally {
    app.process.kill();
  }
}

async function waitFor<T>(what: string, read: () => Promise<T> | T, done: (value: T) => boolean) {
  const deadline = Date.now() + TIMEOUT_MS;
  let last = 'nothing yet';
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (done(value)) return value;
      last = JSON.stringify(value);
    } catch (error) {
      last = String(error);
    }
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}. Last state: ${last}`);
}

interface ProgressRow {
  readonly subject_id: string;
  readonly topic_id: string;
  readonly mastery: number;
  readonly review_count: number;
  readonly fsrs_stability: number;
  readonly fsrs_difficulty: number;
  readonly fsrs_reviewed_at: number;
}

const TABLES = {
  settings: 'SELECT * FROM settings ORDER BY key',
  subjects: 'SELECT * FROM subjects ORDER BY id',
  progress: 'SELECT * FROM topic_progress ORDER BY subject_id, topic_id',
};
const REVIEW_COUNT = 'SELECT sum(review_count) AS total FROM topic_progress';
type Database = { [table in keyof typeof TABLES]: Record<string, unknown>[] };

function query(sql: string): Record<string, unknown>[] {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'), { readOnly: true });
  try {
    return sqlite.prepare(sql).all();
  } finally {
    sqlite.close();
  }
}

function readDatabase(): Database {
  return {
    settings: query(TABLES.settings),
    subjects: query(TABLES.subjects),
    progress: query(TABLES.progress),
  };
}

const countRows = ({ settings, subjects, progress }: Database) =>
  `${subjects.length} subjects, ${progress.length} reviewed topics, ${settings.length} settings`;

function readSavedSetting(key: string): unknown {
  return query(TABLES.settings).find((row) => row.key === key)?.value;
}

async function checkFirstStart(app: App): Promise<void> {
  const listed = await app.evaluate<string[]>(
    "[...document.querySelectorAll('button[data-subject-id]')].map((button) => button.dataset.subjectId).sort()",
  );
  const expected = STARTER_SUBJECTS.map(({ id }) => id).sort();
  check('starter subjects are listed', isDeepStrictEqual(listed, expected), listed.join(', '));

  const stored = query(TABLES.subjects).map(({ id, content }) => ({
    id,
    topicCount: JSON.parse(String(content)).topics.length,
  }));
  const shipped = STARTER_SUBJECTS.map(({ id, topicCount }) => ({ id, topicCount }));
  check(
    'starter subjects are in SQLite',
    isDeepStrictEqual(stored, shipped),
    stored.map(({ id, topicCount }) => `${id} (${topicCount} topics)`).join(', '),
  );
}

/** Ends on the options the system did not suggest, so a restart can prove that they were saved. */
async function checkChoices(app: App): Promise<void> {
  const texts = "document.body.innerText + getComputedStyle(document.querySelector('h1')).color";
  for (const { setting, options, button, applied } of CHOICES) {
    const suggested = await app.evaluate<string>(applied);
    const others = options.filter((option) => option !== suggested);
    for (const option of [...others, suggested]) {
      const before = await app.evaluate<string>(texts);
      await app.click(button(option));
      await app.waitForValue(applied, option);
      await app.waitForValue(`document.querySelector('${button(option)}').ariaPressed`, 'true');
      const missing = setting === 'locale' ? await missingTexts(app, option) : [];
      const changed = (await app.evaluate<string>(texts)) !== before;
      check(
        `choosing ${option} changes the page`,
        changed && missing.length === 0,
        missing.length > 0 ? `missing ${missing.join(' | ')}` : `${applied} = "${option}"`,
      );
      const saved = await waitFor(
        `${setting} to be saved`,
        () => readSavedSetting(setting),
        (value) => value === option,
      );
      check(`${option} is saved in SQLite`, true, `settings.${setting} = "${saved}"`);
    }
    for (const option of others) await choose(app, setting, option);
  }
}

async function missingTexts(app: App, locale: string): Promise<string[]> {
  const catalog = readJson(join(PROJECT, `src/i18n/${locale}.json`));
  const page = await app.evaluate<string>('document.body.innerText');
  return [
    catalog['subjects.title'],
    catalog['theme.light'],
    catalog['theme.dark'],
    ...STARTER_SUBJECTS.map(({ title }) => (locale === 'pl' ? title.pl : title.en)),
  ].filter((text) => !page.includes(text));
}

async function choose(app: App, setting: 'locale' | 'theme', option: string): Promise<void> {
  const choice = CHOICES.find((candidate) => candidate.setting === setting);
  if (choice === undefined) throw new Error(`No such choice: ${setting}`);
  await app.click(choice.button(option));
  await app.waitForValue(choice.applied, option);
  await waitFor(
    `${setting} to be saved`,
    () => readSavedSetting(setting),
    (value) => value === option,
  );
}

async function goToSubjects(app: App): Promise<void> {
  const screen = "document.querySelector('main').dataset.screen";
  while ((await app.evaluate<string>(screen)) !== 'subjects') {
    await app.click('[data-action="back"]');
  }
}

async function openTopics(app: App): Promise<void> {
  await goToSubjects(app);
  await app.click('button[data-subject-id]');
  await app.waitForScreen('topics');
}

const topicButton = (index: number) => `li:nth-child(${index + 1}) button[data-topic-id]`;

/** Opens a topic with its explanation visible. Reviewed topics ask for recall first. */
async function openExplanation(app: App, topic: number): Promise<void> {
  await app.click(topicButton(topic));
  await app.waitForScreen('study');
  await app.evaluate(`document.querySelector('[data-action="reveal"]')?.click()`);
  await app.waitForValue("document.querySelector('[data-rating]') !== null", true);
}

const READ_BADGES = `[...document.querySelectorAll('button[data-topic-id]')]
  .map((button) => button.querySelector('[data-knowledge-state]')?.dataset.knowledgeState)`;

function expectedBadges(): string[] {
  const badges = Array<string>(STARTER_SUBJECTS[0]?.topicCount ?? 0).fill('untouched');
  for (const { topic, state } of STUDY_PLAN) badges[topic] = state;
  return badges;
}

async function checkStudy(app: App): Promise<void> {
  const startedAt = Date.now();
  await openTopics(app);
  for (const { topic, ratings } of STUDY_PLAN) {
    const id = await app.evaluate<string>(
      `document.querySelector('${topicButton(topic)}').dataset.topicId`,
    );
    for (const rating of ratings) {
      await openExplanation(app, topic);
      await app.click(`button[data-rating="${rating}"]`);
      await app.waitForScreen('topics');
    }
    const row = query(TABLES.progress).find(({ topic_id }) => topic_id === id);
    check(
      `${ratings.join(', ')} on one topic is saved in SQLite`,
      isReviewed(row, ratings.length, startedAt),
      JSON.stringify(row),
    );
  }
  const badges = await app.evaluate<string[]>(READ_BADGES);
  check(
    'untouched, weak and mastered show together',
    isDeepStrictEqual(badges, expectedBadges()),
    badges.join(', '),
  );
}

function isReviewed(
  row: Partial<Record<keyof ProgressRow, unknown>> | undefined,
  count: number,
  startedAt: number,
): boolean {
  const inRange = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && value >= min && value <= max;
  return (
    row?.review_count === count &&
    inRange(row.mastery, 0, 1) &&
    inRange(row.fsrs_stability, Number.MIN_VALUE, Number.MAX_VALUE) &&
    inRange(row.fsrs_difficulty, 1, 10) &&
    inRange(row.fsrs_reviewed_at, startedAt, Date.now())
  );
}

interface ExportFile {
  readonly schemaVersion: number;
  readonly exportedAt: string;
  readonly settings: Record<string, string>;
  readonly subjects: { readonly id: string }[];
  readonly progress: { fsrs: { stability: number } }[];
}

/** With the macOS virtual key codes of the US layout. */
const KEYS = {
  tab: { command: 'key', text: '\t', code: 48 },
  escape: { command: 'key', text: '\u001b', code: 53 },
  three: { command: 'key', text: '3', code: 20 },
  modThree: { command: 'key', text: '3', code: 20, mod: true },
  modD: { command: 'key', text: 'd', code: 2, mod: true },
};

const EXPORT_STATE = "document.querySelector('[data-export]')?.dataset.export";
const IMPORT_STATE = "document.querySelector('[data-import]')?.dataset.import";

async function exportTo(app: App, path: string): Promise<ExportFile> {
  await openData(app);
  await app.click('[data-action="export"]');
  await app.waitForValue(EXPORT_STATE, 'saved');
  return readJson(path);
}

async function openData(app: App): Promise<void> {
  await goToSubjects(app);
  await app.click('[data-action="open-data"]');
  await app.waitForScreen('data');
}

function checkExport(file: ExportFile, database: Database): void {
  const expected = {
    schemaVersion: 1,
    exportedAt: file.exportedAt,
    settings: Object.fromEntries(database.settings.map(({ key, value }) => [key, value])),
    subjects: database.subjects.map(({ content }) => JSON.parse(String(content))),
    progress: database.progress.map((row) => ({
      subjectId: row.subject_id,
      topicId: row.topic_id,
      mastery: row.mastery,
      reviewCount: row.review_count,
      fsrs: {
        stability: row.fsrs_stability,
        difficulty: row.fsrs_difficulty,
        reviewedAt: row.fsrs_reviewed_at,
      },
    })),
  };
  check('export holds every row', isDeepStrictEqual(file, expected), countRows(database));
}

/** Hands the file to the page the way the file picker does. */
async function chooseFile(app: App, name: string, content: string): Promise<void> {
  await app.evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}));
    const input = document.querySelector('input[type="file"]');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function checkImport(app: App, file: ExportFile, original: Database): Promise<void> {
  const empty = readDatabase();
  check(
    'a new install starts without progress',
    empty.progress.length === 0 && empty.settings.length === 0,
    countRows(empty),
  );
  await openData(app);

  const broken = structuredClone(file);
  for (const { fsrs } of broken.progress.slice(0, 1)) fsrs.stability = -1;
  await chooseFile(app, 'broken.json', JSON.stringify(broken));
  await app.waitForValue(IMPORT_STATE, 'rejected');
  check(
    'a broken file is rejected and writes nothing',
    isDeepStrictEqual(readDatabase(), empty),
    'data-import="rejected", SQLite unchanged',
  );

  await chooseFile(app, 'backup.json', JSON.stringify(file));
  await app.waitForValue(IMPORT_STATE, 'ready');
  const preview = await app.evaluate<string[]>(
    `[...document.querySelectorAll('[data-import] td')].map((cell) => cell.innerText)`,
  );
  // New, updated and unchanged: subjects, then topics, then settings.
  const expected = [
    ...[0, 0, original.subjects.length],
    ...[original.progress.length, 0, 0],
    ...[original.settings.length, 0, 0],
  ].map(String);
  check(
    'the preview counts what will change',
    isDeepStrictEqual(preview, expected),
    preview.join(' '),
  );
  check(
    'nothing is written before confirming',
    isDeepStrictEqual(readDatabase(), empty),
    'SQLite unchanged',
  );

  await app.click('[data-action="confirm-import"]');
  await app.waitForValue(IMPORT_STATE, 'done');
  const imported = readDatabase();
  check(
    'the import restores every row',
    isDeepStrictEqual(imported, original),
    countRows(imported),
  );
}

async function checkRestart(app: App, saved: Database): Promise<void> {
  for (const { setting, applied } of CHOICES) {
    const value = await app.evaluate<string>(applied);
    const expected = saved.settings.find(({ key }) => key === setting)?.value;
    check(`${setting} survives a restart`, value === expected, `"${value}"`);
  }
  await openTopics(app);
  const badges = await app.evaluate<string[]>(READ_BADGES);
  check(
    'progress survives a restart',
    isDeepStrictEqual(badges, expectedBadges()),
    badges.join(', '),
  );
}

async function checkCancelledExport(app: App): Promise<void> {
  await openData(app);
  await app.evaluate(`(() => {
    window.__exportStates = [];
    const section = document.querySelector('[data-export]');
    new MutationObserver(() => window.__exportStates.push(section.dataset.export))
      .observe(section, { attributeFilter: ['data-export'] });
  })()`);
  await app.click('[data-action="export"]');
  await app.waitForValue('window.__exportStates', ['saving', 'idle']);
  check('cancelling the save dialog is not an error', true, 'saving, then idle');
}

/**
 * Functions for the page. An input inside a label is judged by the label, because that is what the
 * user sees and clicks.
 */
const INSTALL_AUDIT = `(() => {
  const isVisible = (element) =>
    element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const describe = (element) => {
    const { width, height } = element.getBoundingClientRect();
    const name = element.innerText?.trim().replace(/\\s+/g, ' ').slice(0, 40) ?? '';
    return \`<\${element.localName} class="\${element.className}"> "\${name}" \${width}x\${height}\`;
  };
  const resolveColor = (token) => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = \`var(\${token})\`;
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  };
  const toTarget = (element) => element.labels?.[0] ?? element;
  const controls = () =>
    [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex="0"]')]
      .map(toTarget)
      .filter(isVisible);
  // Screen-reader-only text is clipped to one pixel and overflows on purpose.
  const overflows = (element) => {
    const { left, right, width, height } = element.getBoundingClientRect();
    if (width <= 1 || height <= 1) return false;
    const cut = element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1;
    return cut || left < -0.5 || right > document.documentElement.clientWidth + 0.5;
  };
  const isTooSmall = (element) => {
    const { width, height } = element.getBoundingClientRect();
    return width < 43.99 || height < 43.99;
  };
  const hasFaintBorder = (element) => {
    const faint = resolveColor('--osa-border-subtle');
    const style = getComputedStyle(element);
    return ['top', 'right', 'bottom', 'left'].some(
      (side) =>
        style.getPropertyValue(\`border-\${side}-style\`) !== 'none' &&
        style.getPropertyValue(\`border-\${side}-color\`) === faint,
    );
  };
  const hasFocusRing = (element) => {
    const { outlineStyle, outlineWidth, outlineOffset, outlineColor } = getComputedStyle(element);
    return (
      outlineStyle === 'solid' &&
      outlineWidth === '2px' &&
      outlineOffset === '2px' &&
      outlineColor === resolveColor('--osa-focus-ring')
    );
  };
  window.__audit = {
    findProblems: () => ({
      overflow: [document.documentElement, ...document.body.querySelectorAll('*')]
        .filter((element) => isVisible(element) && overflows(element))
        .map(describe),
      small: controls().filter(isTooSmall).map(describe),
      faint: controls().filter(hasFaintBorder).map(describe),
    }),
    focusedControl: () => controls().indexOf(toTarget(document.activeElement)),
    controlCount: () => controls().length,
    describeControl: (index) => describe(controls()[index]),
    controlHasRing: (index) => hasFocusRing(controls()[index]),
    outlined: () =>
      [...document.querySelectorAll('*')]
        .filter((element) => isVisible(element) && getComputedStyle(element).outlineStyle !== 'none')
        .map(describe),
    centerOf: (selector) => {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    },
  };
})()`;

interface PageProblems {
  readonly overflow: string[];
  readonly small: string[];
  readonly faint: string[];
}

const SCREENS: readonly { screen: Screen; open: (app: App, file: ExportFile) => Promise<void> }[] =
  [
    { screen: 'subjects', open: goToSubjects },
    { screen: 'topics', open: openTopics },
    {
      screen: 'study',
      open: async (app) => {
        await openTopics(app);
        await openExplanation(app, 0);
      },
    },
    {
      screen: 'data',
      open: async (app, file) => {
        await openData(app);
        await chooseFile(app, 'mindmap-backup.json', JSON.stringify(file));
        await app.waitForValue(IMPORT_STATE, 'ready');
      },
    },
  ];

async function checkLayouts(app: App, file: ExportFile): Promise<void> {
  const problems = {
    overflow: [] as string[],
    small: [] as string[],
    faint: [] as string[],
    ring: [] as string[],
    mouse: [] as string[],
    screenshots: [] as string[],
  };
  let screenshots = 0;
  let focusStops = 0;
  await app.evaluate(INSTALL_AUDIT);

  for (const layout of LAYOUTS) {
    const { width, height, theme, locale } = layout;
    await applyLayout(app, layout);
    for (const { screen, open } of SCREENS) {
      await open(app, file);
      await settle(app);
      const name = `${screen}-${width}x${height}-${theme}-${locale}`;
      const found = await app.evaluate<PageProblems>('window.__audit.findProblems()');
      problems.overflow.push(...found.overflow.map((problem) => `${name}: ${problem}`));
      problems.small.push(...found.small.map((problem) => `${name}: ${problem}`));
      problems.faint.push(...found.faint.map((problem) => `${name}: ${problem}`));
      if (width === MIN_WIDTH) continue;

      const size = await saveScreenshot(app, name, layout);
      screenshots += 1;
      if (size !== `${width}x${height}`) problems.screenshots.push(`${name}: ${size}`);
      if (width === 1280 && locale === 'pl') {
        const focus = await tabThrough(app);
        focusStops += focus.stops;
        problems.ring.push(...focus.problems.map((problem) => `${name}: ${problem}`));
      }
    }
  }
  // Last, because the pointer stays where it clicked and would show hover colors in the images.
  for (const layout of LAYOUTS.filter(({ width }) => width === 1280)) {
    await applyLayout(app, layout);
    problems.mouse.push(...(await clickWithMouse(app, layout)));
  }

  const views = `${LAYOUTS.length * SCREENS.length} views from ${MIN_WIDTH}x640 to 1440x900`;
  checkAll('nothing overflows sideways', views, problems.overflow);
  checkAll('every control is at least 44x44', views, problems.small);
  checkAll('no control is outlined in border-subtle', views, problems.faint);
  checkAll(
    'Tab reaches every control and shows the focus ring',
    `${focusStops} stops in both themes`,
    problems.ring,
  );
  checkAll('a mouse click shows no focus ring', 'both themes', problems.mouse);
  checkAll('screenshots have 1 pixel per CSS pixel', `${screenshots} files`, problems.screenshots);
}

async function applyLayout(app: App, { width, height, theme, locale }: Layout): Promise<void> {
  await app.send({ command: 'resize', width, height });
  await app.waitForValue('[innerWidth, innerHeight]', [width, height]);
  await choose(app, 'theme', theme);
  await choose(app, 'locale', locale);
}

/** Waits until fonts are in and no transition is running, so measurements and images are final. */
async function settle(app: App): Promise<void> {
  await app.waitForValue(
    `document.fonts.status === 'loaded' &&
      document.getAnimations().every((animation) => animation.playState !== 'running')`,
    true,
  );
}

/** Returns the size of the saved image in pixels. */
async function saveScreenshot(app: App, name: string, { width, height }: Layout): Promise<string> {
  const path = join(ARTIFACTS, `${name}.png`);
  // A scripted click leaves a focus ring that a mouse user would not see.
  await app.evaluate('document.activeElement.blur()');
  await app.send({ command: 'snapshot', path });
  // A Retina display gives two pixels per CSS pixel.
  spawnSync('/usr/bin/sips', ['--resampleHeightWidth', String(height), String(width), path]);
  const header = readFileSync(path).subarray(16, 24);
  return `${header.readUInt32BE(0)}x${header.readUInt32BE(4)}`;
}

async function tabThrough(app: App): Promise<{ stops: number; problems: string[] }> {
  const count = await app.evaluate<number>('window.__audit.controlCount()');
  const describe = (index: number) =>
    app.evaluate<string>(`window.__audit.describeControl(${index})`);
  const problems: string[] = [];
  const reached = new Set<number>();
  let previous = await app.evaluate<number>('window.__audit.focusedControl()');
  // Focus starts anywhere and passes through the window on its way round, hence more presses than
  // controls.
  for (let press = 0; press < 2 * count + 4 && reached.size < count; press += 1) {
    await app.send(KEYS.tab);
    const index = await waitForFocusToMove(app, previous);
    previous = index;
    if (index === -1 || reached.has(index)) continue;
    reached.add(index);
    if (!(await app.evaluate<boolean>(`window.__audit.controlHasRing(${index})`))) {
      problems.push(`no focus ring on ${await describe(index)}`);
    }
  }
  for (let index = 0; index < count; index += 1) {
    if (!reached.has(index)) problems.push(`Tab never reaches ${await describe(index)}`);
  }
  return { stops: reached.size, problems };
}

/** Tab can also move between two places that are not controls, so staying put is not an error. */
async function waitForFocusToMove(app: App, previous: number): Promise<number> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const index = await app.evaluate<number>('window.__audit.focusedControl()');
    if (index !== previous) return index;
    await sleep(20);
  }
  return previous;
}

/** Studies with the real mouse. The app moves focus to what each click opened, which must not show. */
async function clickWithMouse(app: App, { theme, locale }: Layout): Promise<string[]> {
  const problems: string[] = [];
  await goToSubjects(app);
  // The click has to switch the ring off again after the keyboard switched it on.
  await app.send(KEYS.tab);
  for (const { selector, opens } of [
    { selector: 'button[data-subject-id]', opens: 'button[data-topic-id]' },
    { selector: topicButton(0), opens: '[data-action="reveal"]' },
    { selector: '[data-action="reveal"]', opens: 'button[data-rating]' },
  ]) {
    const center = await app.evaluate<object>(
      `window.__audit.centerOf(${JSON.stringify(selector)})`,
    );
    await app.send({ command: 'click', ...center });
    await app.waitForValue(`document.querySelector(${JSON.stringify(opens)}) !== null`, true);
    await settle(app);
    const outlined = await app.evaluate<string[]>('window.__audit.outlined()');
    problems.push(...outlined.map((element) => `${theme}, ${locale}: outline on ${element}`));
  }
  return problems;
}

/** Presses real keys, so that the app menu or WebKit swallowing a shortcut would show. */
async function checkShortcuts(app: App): Promise<void> {
  await goToSubjects(app);
  await app.send(KEYS.modD);
  await app.waitForScreen('data');
  await app.send(KEYS.escape);
  await app.waitForScreen('subjects');
  check('Command+D opens the data screen and Escape returns', true, 'data, then subjects');

  const countReviews = () => Number(query(REVIEW_COUNT)[0]?.total);
  const before = countReviews();
  await openTopics(app);
  await openExplanation(app, 0);
  await app.send(KEYS.three);
  await sleep(300);
  const screen = await app.evaluate<string>("document.querySelector('main').dataset.screen");
  check(
    'a digit alone does not rate',
    screen === 'study' && countReviews() === before,
    `screen "${screen}", ${countReviews() - before} new reviews`,
  );
  await app.send(KEYS.modThree);
  await app.waitForScreen('topics');
  check(
    'Command+3 rates the topic',
    countReviews() === before + 1,
    `${countReviews() - before} new review`,
  );
}

/** Loads each letter by itself, because the families are split into files by character range. */
async function checkFonts(app: App): Promise<void> {
  await app.evaluate(`(() => {
    window.__fonts = null;
    const style = getComputedStyle(document.documentElement);
    const load = async (token) => {
      const family = style.getPropertyValue(token).split(',')[0].trim();
      const faces = await Promise.all(
        [...'aąćęłńóśźż'].map((letter) => document.fonts.load(\`16px \${family}\`, letter)),
      );
      const loaded = faces.every(
        (matches) => matches.length > 0 && matches.every(({ status }) => status === 'loaded'),
      );
      return { family, loaded };
    };
    Promise.all(['--osa-font-reading', '--osa-font-ui', '--osa-font-mono'].map(load)).then(
      (fonts) => { window.__fonts = fonts; },
      (error) => { window.__fonts = [{ family: String(error), loaded: false }]; },
    );
  })()`);
  const fonts = await waitFor(
    'the fonts to load',
    () => app.evaluate<{ family: string; loaded: boolean }[] | null>('window.__fonts'),
    (value) => value !== null,
  );
  check(
    'bundled fonts cover Polish letters',
    fonts?.every(({ loaded }) => loaded) === true,
    JSON.stringify(fonts),
  );
}

async function checkCanary(app: App, requests: string[]): Promise<void> {
  check('no network requests', requests.length === 0, `${requests.length} reached the trap`);
  await app.send({ command: 'open', url: `http://${CANARY_HOST}/` });
  await waitFor(
    'the canary request',
    () => requests,
    (all) => all.some((request) => request.includes(CANARY_HOST)),
  );
  check('trap sees WebKit traffic', true, `canary caught: ${requests[0]}`);
}

/** The sandbox must block a port that is reachable without it. */
function checkSandbox(): void {
  const connect = ['/usr/bin/nc', '-z', '-w', '2', '127.0.0.1', String(TRAP_PORT)] as const;
  const open = spawnSync(connect[0], connect.slice(1)).status;
  const blocked = spawnSync('/usr/bin/sandbox-exec', ['-p', NO_NETWORK, ...connect]).status;
  check(
    'sandbox denies sockets',
    open === 0 && blocked !== 0,
    `connect exits ${open} outside the sandbox and ${blocked} inside`,
  );
}

async function main(): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new Error('This check drives WKWebView and needs macOS 14 or newer.');
  }
  rmSync(ARTIFACTS, { recursive: true, force: true });
  rmSync(APP_DATA, { recursive: true, force: true });
  mkdirSync(ARTIFACTS, { recursive: true });
  build();

  const requests: string[] = [];
  const trap = await startTrap(requests);
  try {
    checkSandbox();

    const exportPath = join(ARTIFACTS, 'export.json');
    const exported = await runApp('first start', exportPath, async (app) => {
      await checkFirstStart(app);
      await checkChoices(app);
      await checkStudy(app);
      return exportTo(app, exportPath);
    });
    const original = readDatabase();
    checkExport(exported, original);

    rmSync(APP_DATA, { recursive: true });
    const secondExportPath = join(ARTIFACTS, 'export-after-import.json');
    const exportedAgain = await runApp('import', secondExportPath, async (app) => {
      await checkImport(app, exported, original);
      return exportTo(app, secondExportPath);
    });
    check(
      'exporting again gives the same file',
      isDeepStrictEqual({ ...exportedAgain, exportedAt: '' }, { ...exported, exportedAt: '' }),
      'equal except exportedAt',
    );

    await runApp('restart', null, async (app) => {
      await checkRestart(app, original);
      await checkCancelledExport(app);
      await checkLayouts(app, exported);
      await checkShortcuts(app);
      await checkFonts(app);
      await checkCanary(app, requests);
    });
  } finally {
    trap.close();
    writeFileSync(join(ARTIFACTS, 'report.json'), `${JSON.stringify({ checks }, null, 2)}\n`);
  }
  if (checks.some(({ passed }) => !passed)) process.exitCode = 1;
}

await main();
