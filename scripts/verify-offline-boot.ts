/**
 * Drives the real desktop app with the network cut off and checks what a user would see: the first
 * start, recalling a covered map, a review session, numeric exercises, the assessments and the
 * calendar, entries from a day of the calendar and from a .txt file, a restart, moving all data to an
 * empty install, the sidebar and its filter, the full-screen map, the Master's chat in the corner
 * and on its own page, the AI Tutor and the material studio against a local mock model, a pull request
 * against a mock GitHub, a subject of the student's own with topics, files and maps made from them,
 * open-ended tests with their history, and the layout of every screen. Writes screenshots, the steps of
 * the study loop, the Tutor, the studio and the topics (walkthrough-*), the exported files and
 * report.json to artifacts/offline-boot/. macOS only.
 *
 * How the network is off without touching the machine's connection:
 * - the app process runs in a kernel sandbox that denies every socket;
 * - WebKit fetches in a separate system process, so its traffic is routed to a local trap that
 *   refuses and records each request. A canary window proves the trap sees WebKit traffic.
 * - WebKit connects to loopback addresses itself, past the trap. The Tutor's mock model listens on
 *   127.0.0.1:47812 for the whole run: the offline runs must send it nothing, and the runs of the Tutor,
 *   the studio, the topics and the open-ended tests must send it all of their requests, and the trap
 *   nothing.
 * - Requests to GitHub normally leave through Rust, which the sandbox stops. For the pull request the
 *   page hands the calls of the HTTP plugin to a mock GitHub on 127.0.0.1:47813 instead. So this run
 *   covers the app up to that plugin and the real keychain, but neither the plugin nor GitHub itself.
 * - The sandbox also stops /usr/bin/open, so a link that the app may open still opens no browser.
 *
 * The Tutor runs save a made-up API key in the login keychain under the verify identifier, enter it
 * only by pasting, never print it, and delete it at the end. The studio does the same with a made-up
 * GitHub token, which arrives from the mock.
 */
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer, type Server } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { runnerImport } from 'vite';
import {
  ELASTICITY_NOTES,
  gradeOf,
  LECTURE_NOTES,
  LECTURE_PARTS,
  LECTURE_SLIDES,
  LECTURE_TRANSCRIPT,
  MARKDOWN,
  MARKERS,
  mapAbout,
  notesAbout,
  OPEN_QUESTIONS,
  PLAIN_TEXT,
  presentation,
  questionsAbout,
  REWRITTEN,
  TRANSCRIPT,
  VAT_NOTES,
} from './intake-materials.ts';

const PROJECT = join(import.meta.dirname, '..');
const ARTIFACTS = join(PROJECT, 'artifacts/offline-boot');
const BINARY = join(PROJECT, 'src-tauri/target/debug/mindmap');
/** Separate from the real app, so a check never reads or deletes the user's data. */
const IDENTIFIER = 'io.github.olortano.mindmap.verify';
const APP_DATA = join(homedir(), 'Library/Application Support', IDENTIFIER);
const TRAP_PORT = 47811;
const CANARY_HOST = 'offline-canary.invalid';
const NO_NETWORK =
  '(version 1)(allow default)(deny network-outbound (remote ip))(deny network-inbound (local ip))(deny network-bind (local ip))(deny process-exec (literal "/usr/bin/open"))';
const TIMEOUT_MS = 20_000;

const LOCALES = ['pl', 'en'] as const;
type Locale = (typeof LOCALES)[number];
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];
type Screen =
  | 'assessments'
  | 'calendar'
  | 'map'
  | 'study'
  | 'review'
  | 'exercise'
  | 'intake'
  | 'glossary'
  | 'data'
  | 'professor'
  | 'topics'
  | 'open-test'
  | 'new-subject';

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

const STATES = {
  untouched: { glyph: '○', pl: 'Jeszcze przed Tobą', en: 'Not started' },
  weak: { glyph: '△', pl: 'Do przećwiczenia', en: 'Needs practice' },
  mastered: { glyph: '●', pl: 'Opanowane', en: 'Mastered' },
} as const;
type State = keyof typeof STATES;

const COVER_ROUNDS: readonly (readonly Rating[])[] = [['good', 'again'], ['hard'], ['easy']];
const STATES_AFTER_COVER: readonly State[] = ['mastered', 'weak', 'untouched'];
type Rating = 'again' | 'hard' | 'good' | 'easy';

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
  readonly mindMap: { readonly nodes: readonly { id: string; label: LocalizedText }[] };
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
    {
      cwd: PROJECT,
      stdio: 'inherit',
      env: { ...process.env, VITE_GITHUB_OAUTH_CLIENT_ID: MOCK_CLIENT_ID },
    },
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
  constructor(savePath: string | null, args: readonly string[]) {
    const { MINDMAP_VERIFY_SAVE_PATH: _, ...env } = process.env;
    this.process = spawn('/usr/bin/sandbox-exec', ['-p', NO_NETWORK, BINARY, ...args], {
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

/**
 * AppKit reads its defaults from the arguments too, so one start can have another system theme than
 * the machine. It takes `Dark` for the first name, but not `Light`.
 */
const SYSTEM_THEME_ARGS = {
  light: ['-NSRequiresAquaSystemAppearance', 'YES'],
  dark: ['-AppleInterfaceStyle', 'Dark'],
} satisfies Record<Theme, string[]>;
/** AppKit's own remark about the first of them. */
const FORCED_LIGHT_NOTE = /^.*\bNSRequiresAquaSystemAppearance=YES\n/m;

/** Starts the app, runs `steps`, and checks that the whole run was free of errors. */
async function runApp<T>(
  name: string,
  savePath: string | null,
  steps: (app: App) => Promise<T>,
  args: readonly string[] = [],
): Promise<T> {
  const app = new App(savePath, args);
  try {
    await app.waitForScreen(GROUND);
    const result = await steps(app);
    const errors = await app.evaluate<string[]>('window.__pageErrors');
    check(`${name}: no console errors`, errors.length === 0, JSON.stringify(errors));
    const exitCode = await app.quit();
    check(`${name}: app quits cleanly`, exitCode === 0, `exit ${exitCode}`);
    const stderr = app.stderr.replace(FORCED_LIGHT_NOTE, '');
    check(`${name}: no Rust errors`, stderr === '', JSON.stringify(stderr));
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
  readonly card_id: string;
  readonly mastery: number;
  readonly review_count: number;
  readonly fsrs_stability: number;
  readonly fsrs_difficulty: number;
  readonly fsrs_reviewed_at: number;
}

interface AttemptRow {
  readonly subject_id: string;
  readonly exercise_id: string;
  readonly answered_at: number;
  readonly variant: number;
  readonly answer: number;
  readonly unit: string;
  readonly outcome: string;
  readonly hints_used: number;
  readonly card_id: string | null;
}

const TABLES = {
  settings: 'SELECT * FROM settings ORDER BY key',
  subjects: 'SELECT * FROM subjects ORDER BY id',
  progress: 'SELECT * FROM card_progress ORDER BY subject_id, card_id',
  attempts: 'SELECT * FROM exercise_attempts ORDER BY subject_id, exercise_id, answered_at',
  entries: 'SELECT * FROM organizer_entries ORDER BY due_date, due_time, id',
  checks: 'SELECT * FROM study_checks ORDER BY day, task_id',
  provider: 'SELECT * FROM tutor_provider',
  threads: 'SELECT * FROM tutor_threads ORDER BY started_at, id',
  messages: 'SELECT * FROM tutor_messages ORDER BY thread_id, sent_at',
  questions: 'SELECT * FROM tutor_quiz_questions ORDER BY thread_id, asked_at, position',
  drafts: 'SELECT * FROM kb_drafts ORDER BY subject_id, updated_at, id',
  studySubjects: 'SELECT * FROM kb_subjects ORDER BY id',
  studyTopics: 'SELECT * FROM kb_topics ORDER BY subject_id, position',
  studyTerms: 'SELECT * FROM kb_terms ORDER BY subject_id, position',
  studyExercises: 'SELECT * FROM kb_exercises ORDER BY subject_id, position',
  flashcards: 'SELECT * FROM kb_flashcards ORDER BY subject_id, position',
  topics: 'SELECT * FROM course_topics ORDER BY subject_id, position, id',
  topicFiles: 'SELECT * FROM topic_files ORDER BY topic_id, added_at, name',
  topicMaps: 'SELECT * FROM topic_maps ORDER BY topic_id',
  openTests: 'SELECT * FROM open_tests ORDER BY finished_at DESC, id',
  openAnswers: 'SELECT * FROM open_test_answers ORDER BY test_id, position',
};
const REVIEW_COUNT = 'SELECT sum(review_count) AS total FROM card_progress';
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
    attempts: query(TABLES.attempts),
    entries: query(TABLES.entries),
    checks: query(TABLES.checks),
    provider: query(TABLES.provider),
    threads: query(TABLES.threads),
    messages: query(TABLES.messages),
    questions: query(TABLES.questions),
    drafts: query(TABLES.drafts),
    studySubjects: query(TABLES.studySubjects),
    studyTopics: query(TABLES.studyTopics),
    studyTerms: query(TABLES.studyTerms),
    studyExercises: query(TABLES.studyExercises),
    flashcards: query(TABLES.flashcards),
    topics: query(TABLES.topics),
    topicFiles: query(TABLES.topicFiles),
    topicMaps: query(TABLES.topicMaps),
    openTests: query(TABLES.openTests),
    openAnswers: query(TABLES.openAnswers),
  };
}

const countRows = (database: Database) =>
  Object.entries(database)
    .map(([table, rows]) => `${rows.length} ${table}`)
    .join(', ');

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

const SYSTEM_THEME = "(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')";
const APPLIED_THEME = 'document.documentElement.dataset.theme';
const PRESSED_THEMES = `[...document.querySelectorAll('button[data-theme-choice][aria-pressed="true"]')]
  .map((button) => button.dataset.themeChoice)`;

/** Ends on the options the system did not suggest, so a restart can prove that they were saved. */
async function checkChoices(app: App): Promise<void> {
  const outside = await app.evaluate<number>(
    "document.querySelectorAll('button[lang], button[data-theme-choice]').length",
  );
  await goTo(app, 'data');
  const untouched = await app.evaluate<object>(
    `({ pressed: ${PRESSED_THEMES}, follows: ${APPLIED_THEME} === ${SYSTEM_THEME} })`,
  );
  check(
    'language and theme are chosen in the settings, and until then the theme follows the system',
    outside === 0 &&
      isDeepStrictEqual(untouched, { pressed: ['system'], follows: true }) &&
      readSavedSetting('theme') === undefined,
    `${outside} of the buttons on the first screen, ${JSON.stringify(untouched)}`,
  );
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

/** Expects another theme than the system's to be chosen, and chooses it again at the end. */
async function checkSystemChoice(app: App): Promise<void> {
  await goTo(app, 'data');
  const before = await app.evaluate<Theme>(APPLIED_THEME);
  await choose(app, 'theme', 'system');
  const pressed = await app.evaluate<string[]>(PRESSED_THEMES);
  const after = await app.evaluate<Theme>(APPLIED_THEME);
  check(
    'System is a choice of its own, which is saved and takes the theme of the system',
    before !== after && isDeepStrictEqual(pressed, ['system']),
    `${before}, then ${after}, settings.theme = "${readSavedSetting('theme')}"`,
  );
  await choose(app, 'theme', before);
}

async function missingTexts(app: App, locale: string): Promise<string[]> {
  const catalog = readJson(join(PROJECT, `src/i18n/${locale}.json`));
  const page = await app.evaluate<string>('document.body.innerText');
  return [
    ...(locale === 'pl'
      ? ['Ustawienia', 'Zaliczenia', 'Kalendarz']
      : ['Settings', 'Assessments', 'Calendar']),
    catalog['theme.light'],
    catalog['theme.dark'],
    catalog['data.exportTitle'],
    ...STARTER_SUBJECTS.map(({ title }) => (locale === 'pl' ? title.pl : title.en)),
  ].filter((text) => !page.includes(text));
}

/**
 * Changes a setting unless it is in force already. That takes the settings screen, so this comes back
 * to a screen with a row in the sidebar. Every other one is for the caller to open again.
 */
async function choose(app: App, setting: 'locale' | 'theme', option: string): Promise<void> {
  const choice = CHOICES.find((candidate) => candidate.setting === setting);
  if (choice === undefined) throw new Error(`No such choice: ${setting}`);
  const { applied, button } = choice;
  const isInForce = `${applied} === ${option === 'system' ? SYSTEM_THEME : JSON.stringify(option)}`;
  if (readSavedSetting(setting) === option && (await app.evaluate<boolean>(isInForce))) return;
  const screen = await app.evaluate<Screen>(SCREEN);
  await goTo(app, 'data');
  await app.click(button(option));
  await app.waitForValue(isInForce, true);
  await waitFor(
    `${setting} to be saved`,
    () => readSavedSetting(setting),
    (value) => value === option,
  );
  if (isInSidebar(screen)) await goTo(app, screen);
}

const SCREEN = "document.querySelector('main')?.dataset.screen";
const GROUND = 'assessments';
/** The screens with a row of their own in the sidebar, and those behind the tabs of a subject. */
const SIDEBAR_PLACES = [GROUND, 'calendar', 'intake', 'data'] as const;
const COURSE_TABS = ['map', 'topics', 'open-test', 'review', 'glossary'] as const;
type SidebarPlace = (typeof SIDEBAR_PLACES)[number];
type Place = SidebarPlace | (typeof COURSE_TABS)[number];
const isInSidebar = (screen: Screen): screen is SidebarPlace =>
  SIDEBAR_PLACES.some((place) => place === screen);

/** A click on the active row closes it, so a place that is shown already is left alone. */
async function goTo(app: App, place: Place): Promise<void> {
  if ((await app.evaluate<Screen>(SCREEN)) === place) return;
  await setFullScreen(app, false);
  await app.click(
    isInSidebar(place) ? `[data-action="go-${place}"]` : `[data-course-tab="${place}"]`,
  );
  await app.waitForScreen(place);
}

const FIRST_SUBJECT = 'button[data-subject-id]';
const subjectRow = (subjectId: string) => `button[data-subject-id="${subjectId}"]`;

/** Through the assessments, because a click on the subject that is open would close it. */
async function openSubject(app: App, subjectId?: string): Promise<void> {
  await goTo(app, GROUND);
  await clearFilter(app);
  await app.click(subjectId === undefined ? FIRST_SUBJECT : subjectRow(subjectId));
  await app.waitForScreen('map');
}

const FILTER_FIELD = `document.querySelector('[data-action="filter-subjects"]')`;
const CLEAR_FILTER = '[data-action="clear-subject-filter"]';
/** The filter outlives a change of the screen, and would hide the row to open next. */
async function clearFilter(app: App): Promise<void> {
  await app.evaluate(`document.querySelector('${CLEAR_FILTER}')?.click()`);
  await app.waitForValue(`${FILTER_FIELD}?.value ?? ''`, '');
}

const IS_FULL = "document.querySelector('main')?.dataset.full === 'true'";
async function setFullScreen(app: App, isFull: boolean): Promise<void> {
  if ((await app.evaluate<boolean>(IS_FULL)) === isFull) return;
  await app.click('[data-action="full-screen"]');
  await app.waitForValue(IS_FULL, isFull);
}

const HAS_OUTLINE = "document.querySelector('.outline-pane') !== null";
async function setOutline(app: App, isOpen: boolean): Promise<void> {
  if ((await app.evaluate<boolean>(HAS_OUTLINE)) === isOpen) return;
  await app.click('[data-action="outline"]');
  await app.waitForValue(HAS_OUTLINE, isOpen);
}

const CORNER = 'button[data-action="toggle-chat"]';
const HAS_CHAT = "document.querySelector('[data-chat-panel]') !== null";
/** The chat stays open behind the page of the Master, so that page is closed first. */
async function setChat(app: App, isOpen: boolean): Promise<void> {
  // A chat that is writing to SQLite does not close.
  await app.waitForValue(`${EXCHANGE} === 'saving'`, false);
  if ((await app.evaluate<Screen>(SCREEN)) === 'professor') {
    await app.click('[data-action="close-panel"]');
    await app.waitForScreen(GROUND);
  }
  if ((await app.evaluate<boolean>(HAS_CHAT)) === isOpen) return;
  await app.click(CORNER);
  await app.waitForValue(HAS_CHAT, isOpen);
}

async function expandChat(app: App): Promise<void> {
  await app.click('[data-action="expand-chat"]');
  await app.waitForScreen('professor');
}

async function leavePage(app: App, behind: Screen): Promise<void> {
  await app.click('[data-action="back"]');
  await app.waitForScreen(behind);
  await app.waitForValue(HAS_CHAT, true);
}

const MAP_READY = `document.querySelector('[data-canvas]')?.dataset.layout`;

/** Ends on the whole map with its root selected, nothing covered and the outline closed. */
async function openMap(app: App, subjectId?: string): Promise<void> {
  await openSubject(app, subjectId);
  for (const toggle of ['cover', 'focus']) {
    await app.evaluate(
      `document.querySelector('[data-action="${toggle}"][aria-pressed="true"]')?.click()`,
    );
  }
  await setOutline(app, true);
  await search(app, '');
  await app.waitForValue(MAP_READY, 'ready');
  await app.click('[role="treeitem"]');
  await setOutline(app, false);
}

async function selectBranch(app: App): Promise<void> {
  await setOutline(app, true);
  await app.click('[role="treeitem"][aria-level="2"]');
  await setOutline(app, false);
}

const search = (app: App, query: string) => typeInto(app, 'search', query);

const typeInto = (app: App, action: string, text: string) =>
  fillIn(app, `[data-action="${action}"]`, text);

/** Fills in a text field the way typing does, so that React notices. */
async function fillIn(app: App, selector: string, text: string): Promise<void> {
  await waitFor(
    `the field ${selector}`,
    () =>
      app.evaluate<boolean>(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (input === null) return false;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(text)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`),
    Boolean,
  );
}

/** Picks an option of a select the way a person does, so that React notices. */
async function chooseOption(app: App, selector: string, value: string): Promise<void> {
  await app.evaluate(`(() => {
    const picker = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(picker, ${JSON.stringify(value)});
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await settle(app);
}

async function openCover(app: App): Promise<void> {
  await openMap(app);
  await app.click('[data-action="cover"]');
  await app.waitForValue("document.querySelector('[data-covered]') !== null", true);
}

async function openTopic(app: App): Promise<void> {
  await openMap(app);
  await selectBranch(app);
  await app.click('[data-action="read-topic"]');
  await app.waitForScreen('study');
  await app.evaluate(`document.querySelector('[data-action="reveal"]')?.click()`);
  await app.waitForValue(RATINGS_SHOWN, true);
}

const RATINGS_SHOWN = "document.querySelector('[data-rating]') !== null";
const SELECTED = `document.querySelector('[data-map-node][aria-current="true"]')?.dataset.mapNode`;
const COVERED_COUNT = "document.querySelectorAll('[data-map-node][data-covered]').length";

interface ShownNode {
  readonly id: string;
  readonly state: State;
  readonly text: string;
  readonly background: string;
}

async function readNodes(app: App): Promise<ShownNode[]> {
  // A color is halfway between two states while it fades.
  await settle(app);
  return app.evaluate<
    ShownNode[]
  >(`[...document.querySelectorAll('[data-map-node]')].map((node) => ({
    id: node.dataset.mapNode,
    state: node.dataset.knowledgeState,
    text: node.innerText.replace(/\\s+/g, ' ').trim(),
    background: getComputedStyle(node).backgroundColor,
  }))`);
}

function findWrongStates(nodes: readonly ShownNode[], locale: Locale): string[] {
  const colors = new Map<State, string>();
  return nodes.flatMap(({ id, state, text, background }) => {
    const expected = `${STATES[state].glyph} ${STATES[state][locale]}`;
    const color = colors.get(state) ?? background;
    colors.set(state, color);
    const isShared = [...colors].some(([other, used]) => other !== state && used === background);
    return text.endsWith(expected) && color === background && !isShared
      ? []
      : [`${id} is ${state} but shows "${text}" on ${background}`];
  });
}

const stateList = (nodes: readonly ShownNode[]) => nodes.map(({ id, state }) => `${id}: ${state}`);

async function recallPoint(app: App, rating: Rating): Promise<string> {
  const id = await app.evaluate<string>(SELECTED);
  const before = await app.evaluate<number>(COVERED_COUNT);
  await app.send(KEYS.space);
  await app.waitForValue(RATINGS_SHOWN, true);
  await app.waitForValue(COVERED_COUNT, before - 1);
  await app.send(KEYS[rating]);
  await app.waitForValue(RATINGS_SHOWN, false);
  return id;
}

let walkthroughSteps = 0;
async function photographStep(app: App, name: string): Promise<void> {
  walkthroughSteps += 1;
  await settle(app);
  await saveScreenshot(app, `walkthrough-${walkthroughSteps}-${name}`, WALKTHROUGH_LAYOUT);
}
const WALKTHROUGH_LAYOUT: Layout = { width: 1440, height: 900, theme: 'light', locale: 'pl' };

async function checkCover(app: App): Promise<ShownNode[]> {
  const startedAt = Date.now();
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openMap(app);
  await photographStep(app, 'map-before');
  const points: string[] = [];
  const given = new Map<string, number>();

  for (const [round, ratings] of COVER_ROUNDS.entries()) {
    await app.send(KEYS.z);
    await app.waitForValue(`${COVERED_COUNT} > 0`, true);
    if (round === 0) await checkNothingLeaks(app);
    for (const rating of ratings) {
      if (points.length === 0) {
        await photographStep(app, 'covered');
        await app.send(KEYS.space);
        await app.waitForValue(RATINGS_SHOWN, true);
        await photographStep(app, 'uncovered');
        const hint = await app.evaluate<string>(
          "document.querySelector('[data-leave-hint]').innerText.trim()",
        );
        check('Cover shows the way out', hint.endsWith('Esc'), hint);
        await app.send(KEYS.escape);
        await app.waitForValue(COVERED_COUNT, 0);
        await app.send(KEYS.z);
        await app.waitForValue(`${COVERED_COUNT} > 0`, true);
      }
      const id = await recallPoint(app, rating);
      if (!points.includes(id)) points.push(id);
      given.set(id, (given.get(id) ?? 0) + 1);
    }
    if (round === 0) await photographStep(app, 'rated');
    await app.send(KEYS.escape);
    await app.waitForValue(COVERED_COUNT, 0);
  }

  const rows = query(TABLES.progress);
  const rowOf = (id: string | undefined) =>
    rows.find(({ card_id }) => card_id === `topic:${id}` || card_id === `node:${id}`);
  for (const id of points) {
    const row = rowOf(id);
    check(
      `the ratings of "${id}" in Cover are saved in SQLite`,
      isReviewed(row, given.get(id) ?? 0, startedAt),
      JSON.stringify(row),
    );
  }

  const nodes = await readNodes(app);
  const states = nodes.slice(1, 1 + STATES_AFTER_COVER.length).map(({ state }) => state);
  check(
    'rated points turn mastered and weak on the map',
    isDeepStrictEqual(states, STATES_AFTER_COVER),
    states.join(', '),
  );
  checkAll(
    'every point pairs a glyph, words and a color',
    `${nodes.length} points`,
    findWrongStates(nodes, WALKTHROUGH_LAYOUT.locale),
  );
  return nodes;
}

async function checkNothingLeaks(app: App): Promise<void> {
  await setOutline(app, true);
  const html = await app.evaluate<string>('document.body.innerHTML');
  const [subject] = STARTER_SUBJECTS;
  const labels = subject?.mindMap.nodes.slice(1).map(({ label }) => label.pl) ?? [];
  checkAll(
    'Cover keeps every hidden label out of the page',
    `${labels.length} labels`,
    labels.filter((label) => html.includes(label)),
  );
  await setOutline(app, false);
}

async function checkReview(app: App): Promise<void> {
  const startedAt = Date.now();
  await goTo(app, 'review');
  const cardId = "document.querySelector('[data-card-id]')?.dataset.cardId";
  const card = await app.evaluate<string>(cardId);
  await app.send(KEYS.space);
  await app.waitForValue(RATINGS_SHOWN, true);
  await photographStep(app, 'review');
  await app.send(KEYS.good);
  await app.waitForValue(`${cardId} !== ${JSON.stringify(card)}`, true);
  const row = query(TABLES.progress).find(({ card_id }) => card_id === card);
  check(
    'a card rated in a review session is saved in SQLite',
    isReviewed(row, 1, startedAt),
    JSON.stringify(row),
  );
  await openMap(app);
  const nodeId = card.replace(/^\w+:/, '');
  const node = (await readNodes(app)).find(({ id }) => id === nodeId);
  check(
    'the reviewed card changes its point on the map',
    node?.state === 'weak',
    `${card}: ${node?.text}`,
  );
  await photographStep(app, 'map-after');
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

const EXERCISE = {
  subjectId: 'microeconomics',
  id: 'equilibrium-price',
  topicId: 'supply-and-demand',
};
const TOPIC_CARD = `topic:${EXERCISE.topicId}`;
const FLASHCARD = `exercise:${EXERCISE.id}`;

const VARIANT = "document.querySelector('[data-variant]')?.dataset.variant";
const HINT_COUNT = "document.querySelector('[data-hints]')?.dataset.hints";
const VERDICT = "document.querySelector('[data-verdict]')?.dataset.verdict";
const BADGE = "document.querySelector('[data-queued]')?.dataset.queued";
const ANSWER_FIELD = `document.querySelector('[data-action="answer"]')`;
const SOLUTION_LINES = `[...document.querySelectorAll('[data-solution] li')].map((line) => line.innerText)`;

async function openExercises(app: App): Promise<void> {
  await openSubject(app, EXERCISE.subjectId);
  await goTo(app, 'review');
  await app.click('[data-tab="exercise"]');
  await app.waitForScreen('exercise');
}

async function openFirstExercise(app: App): Promise<void> {
  await openExercises(app);
  const isFirst = `(() => {
    const button = document.querySelector('[data-action="previous-exercise"]');
    button.click();
    return button.ariaDisabled === 'true';
  })()`;
  await waitFor('the first exercise', () => app.evaluate<boolean>(isFirst), Boolean);
}

async function equilibriumPrice(app: App): Promise<number> {
  const prompt = await app.evaluate<string>("document.querySelector('[data-prompt]').innerText");
  const [, a, b, d, c] =
    /Qd = (\d+) − (\d+) · P\D+Qs = (\d+) · P − (\d+)/.exec(prompt)?.map(Number) ?? [];
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    throw new Error(`No numbers in the prompt: ${prompt}`);
  }
  // Qd = Qs at the price P where a − bP = dP − c.
  return (a + c) / (b + d);
}

async function sendAnswer(app: App, text: string, outcome: string): Promise<void> {
  await app.evaluate(`(() => {
    const field = ${ANSWER_FIELD};
    field.value = ${JSON.stringify(text)};
    field.form.requestSubmit();
  })()`);
  await app.waitForValue(VERDICT, outcome);
}

const savedProgress = (cardId: string) =>
  query(TABLES.progress).find(
    ({ subject_id, card_id }) => subject_id === EXERCISE.subjectId && card_id === cardId,
  ) as ProgressRow | undefined;
const savedAttempts = () =>
  (query(TABLES.attempts) as unknown as AttemptRow[]).filter(
    ({ subject_id, exercise_id }) =>
      subject_id === EXERCISE.subjectId && exercise_id === EXERCISE.id,
  );

/** Bayesian Knowledge Tracing by hand: 10% slips, 20% lucky guesses, 15% learned per answer. */
function masteryAfter(before: number, isRight: boolean): number {
  const known = before * (isRight ? 0.9 : 0.1);
  const unknown = (1 - before) * (isRight ? 0.2 : 0.8);
  const posterior = known / (known + unknown);
  return posterior + (1 - posterior) * 0.15;
}

const isNear = (value: number | undefined, expected: number) =>
  value !== undefined && Math.abs(value - expected) < 1e-12;

async function checkExercise(app: App): Promise<void> {
  const startedAt = Date.now();
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openExercises(app);
  const shown = await app.evaluate<string>(
    "document.querySelector('[data-exercise-id]').dataset.exerciseId",
  );
  check('practice starts with the first exercise', shown === EXERCISE.id, shown);
  const result = await equilibriumPrice(app);
  await photographStep(app, 'exercise');

  await app.send(KEYS.h);
  await app.waitForValue(HINT_COUNT, '1');
  await photographStep(app, 'exercise-hint');
  await app.evaluate(`${ANSWER_FIELD}.focus()`);
  await app.send(KEYS.h);
  await app.waitForValue(`${ANSWER_FIELD}.value`, 'h');
  const hints = await app.evaluate<string>(HINT_COUNT);
  check('H shows a hint, and is only text in the answer field', hints === '1', `${hints} hint`);
  await app.evaluate(`${ANSWER_FIELD}.form.requestSubmit()`);
  await app.waitForValue("document.querySelector('[data-input]').dataset.input", 'invalid');
  check(
    'text that is not a number is no attempt',
    savedAttempts().length === 0,
    `${savedAttempts().length} attempts`,
  );

  const before = savedProgress(TOPIC_CARD);
  await sendAnswer(app, (result * 2).toFixed(2).replace('.', ','), 'wrong-value');
  const [wrong] = savedAttempts();
  const flashcard = savedProgress(FLASHCARD);
  const lowered = savedProgress(TOPIC_CARD);
  check(
    'a wrong answer is saved with its flashcard',
    wrong?.outcome === 'wrong-value' &&
      wrong.hints_used === 1 &&
      wrong.card_id === FLASHCARD &&
      wrong.answer === Number((result * 2).toFixed(2)) &&
      isReviewed(flashcard, 1, startedAt),
    `${JSON.stringify(wrong)} ${JSON.stringify(flashcard)}`,
  );
  check(
    'a wrong answer lowers the topic by the expected amount',
    isNear(lowered?.mastery, masteryAfter(before?.mastery ?? 0.2, false)) &&
      (lowered?.mastery ?? 1) < (before?.mastery ?? 0.2),
    `${before?.mastery} to ${lowered?.mastery}`,
  );
  const badge = await app.evaluate<string>(BADGE);
  const focus = await app.evaluate<boolean>("document.activeElement.matches('[data-verdict]')");
  check('the verdict has the focus and shows the flashcard', badge === FLASHCARD && focus, badge);
  await photographStep(app, 'exercise-wrong');

  for (const count of ['2', '3']) {
    await app.send(KEYS.h);
    await app.waitForValue(HINT_COUNT, count);
  }
  await app.waitForValue(`document.querySelector('[data-action="show-hint"]') === null`, true);
  check('H shows the hints one by one until none is left', true, '3 of 3');
  await photographStep(app, 'exercise-all-hints');

  await app.click('[data-action="show-solution"]');
  await app.waitForValue("document.querySelector('[data-solution]') !== null", true);
  const lines = await app.evaluate<string[]>(SOLUTION_LINES);
  const font = await app.evaluate<string>(
    "getComputedStyle(document.querySelector('[data-solution] li')).fontFamily",
  );
  const last = Number(/([\d,]+) PLN$/.exec(lines.at(-1) ?? '')?.[1]?.replace(',', '.'));
  check(
    'the solution ends with the result and is set in IBM Plex Mono',
    lines.length === 3 && last === Number(result.toPrecision(6)) && /^"?IBM Plex Mono\b/.test(font),
    `${lines.join(' | ')} in ${font}`,
  );
  await photographStep(app, 'exercise-solution');

  const variant = await app.evaluate<string>(VARIANT);
  await app.click('[data-action="new-numbers"]');
  await app.waitForValue(VARIANT, String(Number(variant) + 1));
  const next = await equilibriumPrice(app);
  // 0.6% off, where the exercise allows 1%.
  await sendAnswer(app, `P = ${(next * 1.006).toFixed(4).replace('.', ',')} zł`, 'correct');
  const right = savedAttempts().at(-1);
  const raised = savedProgress(TOPIC_CARD);
  check(
    'an answer within the tolerance is correct',
    right?.outcome === 'correct' && right.hints_used === 0 && right.answer !== next,
    `${right?.answer} for ${next}`,
  );
  check(
    'a correct answer raises the topic by the expected amount',
    isNear(raised?.mastery, masteryAfter(lowered?.mastery ?? 0, true)) &&
      raised?.review_count === (before?.review_count ?? 0) + 2,
    `${lowered?.mastery} to ${raised?.mastery}`,
  );
  check(
    'a correct answer reviews the flashcard that already exists',
    right?.card_id === FLASHCARD && isReviewed(savedProgress(FLASHCARD), 2, startedAt),
    JSON.stringify(savedProgress(FLASHCARD)),
  );
  const percent = await app.evaluate<string>(
    "document.querySelector('main [data-mastery]').innerText",
  );
  check(
    'the page shows the saved mastery',
    percent.includes(`${Math.round((raised?.mastery ?? 0) * 100)}%`),
    percent,
  );
  await photographStep(app, 'exercise-correct');
}

/** After a restart the page shows nothing of the attempt itself, only that a flashcard waits. */
async function checkExerciseAfterRestart(app: App): Promise<void> {
  await openFirstExercise(app);
  await app.waitForValue(BADGE, FLASHCARD);
  const outcomes = savedAttempts().map(({ outcome }) => outcome);
  check(
    'attempts and the flashcard survive a restart',
    isDeepStrictEqual(outcomes, ['wrong-value', 'correct']) &&
      savedProgress(FLASHCARD)?.review_count === 2,
    `${outcomes.join(', ')}, badge for ${FLASHCARD}`,
  );
  await photographStep(app, 'exercise-after-restart');
}

/** The Tutor has no screen yet, so this stands in for one. */
function saveConversation(): void {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'), { timeout: 5000 });
  try {
    sqlite.exec(`
      BEGIN;
      INSERT INTO tutor_provider VALUES (1, 'ollama', 'llama3.2:3b', 'http://localhost:11434/v1');
      INSERT INTO tutor_threads VALUES
        ('5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942', 'statistics', 1000, 'hypothesis-testing', 1002),
        ('f0c86b1e-29d7-4a05-b3c4-6e1d90a7258f', 'statistics', 2000, NULL, NULL);
      INSERT INTO tutor_messages VALUES
        ('5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942', 1001, 'student', 'question', 'Żółć? 🤔'),
        ('5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942', 1002, 'tutor', NULL, 'To…'),
        ('5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942', 1003, 'student', 'simpler', '');
      INSERT INTO tutor_quiz_questions VALUES
        ('5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942', 1004, 0, 'p-value', '["sample","p-value"]', 'sample'),
        ('5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942', 1004, 1, 'sample', '["sample","p-value"]', NULL);
      COMMIT`);
  } finally {
    sqlite.close();
  }
}

/** No screen ticks the tasks of a day any more, but SQLite and the exports keep the ticks they hold. */
function saveTicks(): void {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'), { timeout: 5000 });
  try {
    sqlite.exec(`
      INSERT INTO study_checks (day, task_id) VALUES
        ('2026-03-02', 'topic:microeconomics/price-elasticity'),
        ('2026-03-03', 'entry:0b8f6a52-93d1-4c7e-8f25-d6a1e4c3907b')`);
  } finally {
    sqlite.close();
  }
}

/** Stands in for waiting a month. Only while the app is closed. */
function makeFlashcardDue(): void {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'));
  try {
    const { changes } = sqlite
      .prepare('UPDATE card_progress SET fsrs_reviewed_at = fsrs_reviewed_at - ? WHERE card_id = ?')
      .run(30 * 86_400_000, FLASHCARD);
    if (changes !== 1) throw new Error(`Expected one ${FLASHCARD}, changed ${changes}`);
  } finally {
    sqlite.close();
  }
}

async function checkFlashcard(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openSubject(app, EXERCISE.subjectId);
  await goTo(app, 'review');
  const card = await app.evaluate<string>(
    "document.querySelector('[data-card-id]').dataset.cardId",
  );
  const result = await equilibriumPrice(app);
  await app.click('[data-action="reveal"]');
  await app.waitForValue(RATINGS_SHOWN, true);
  const line = (await app.evaluate<string[]>(SOLUTION_LINES)).at(-1) ?? '';
  const shown = result.toPrecision(6).replace('.', ',').replace(/,?0+$/, '');
  check(
    'a due exercise comes back in the flashcards with its solution',
    card === FLASHCARD && line.includes(shown),
    `${card}: ${line}`,
  );
  await photographStep(app, 'exercise-flashcard');
  await app.click('[data-rating="good"]');
  await waitFor(
    'the rating to be saved',
    () => savedProgress(FLASHCARD)?.review_count,
    (count) => count === 3,
  );
  check('the flashcard of an exercise is rated like any other', true, 'review 3 is in SQLite');
}

interface EntryRow {
  readonly id: string;
  readonly subject_id: string | null;
  readonly kind: string;
  readonly note: string;
  readonly due_date: string;
  readonly due_time: string | null;
  readonly weight: number;
  readonly is_completed: number;
  readonly updated_at: number;
}

const savedEntries = () => query(TABLES.entries) as unknown as EntryRow[];

const twoDigits = (value: number) => String(value).padStart(2, '0');
const isoDay = (date: Date) =>
  `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
const clockNow = () => new Date().toTimeString().slice(0, 5);

function inDays(days: number, from = new Date()): Date {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, 12);
}

function nextFriday(clock: string): Date {
  const days = (5 - new Date().getDay() + 7) % 7;
  return inDays(days === 0 && clock < clockNow() ? 7 : days);
}

const MONTHS = {
  pl: ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
} satisfies Record<Locale, string[]>;
const fridayPill = (date: Date, clock: string, locale: Locale) =>
  `${locale === 'pl' ? 'Pt' : 'Fri'} ${date.getDate()} ${MONTHS[locale][date.getMonth()]} · ${clock}`;

const PREVIEW = "(document.querySelector('[data-preview]')?.dataset.preview ?? null)";
const QUICK_ADD = "document.querySelector('[data-quick-add]')?.dataset.quickAdd";
const QUICK_ADD_FIELD = `document.querySelector('[data-action="quick-add"]')`;
const OPEN_ENTRY_IDS = `[...document.querySelectorAll('[data-entry-id]')]
  .filter((row) => row.closest('[data-completed]') === null).map((row) => row.dataset.entryId)`;
const FOCUSED_DAY = 'document.activeElement?.dataset.day ?? null';

/** What was typed and chosen before stays between the screens, so each starts from the same state. */
async function openAssessments(app: App): Promise<void> {
  await goTo(app, GROUND);
  await closeCalendarPanel(app);
  await typeInto(app, 'quick-add', '');
}

async function openCalendar(app: App): Promise<void> {
  await goTo(app, 'calendar');
  await closeCalendarPanel(app);
  await app.click('[data-calendar-view="month"]');
  await app.click('[data-action="calendar-today"]');
}

async function addEntry(app: App, text: string, preview: string): Promise<EntryRow> {
  const known = new Set(savedEntries().map(({ id }) => id));
  await typeInto(app, 'quick-add', text);
  await app.waitForValue(PREVIEW, preview);
  await app.evaluate(`${QUICK_ADD_FIELD}.focus()`);
  await app.send(KEYS.enter);
  const added = await waitFor(
    `"${text}" to be saved`,
    () => savedEntries().find(({ id }) => !known.has(id)),
    (row) => row !== undefined,
  );
  if (added === undefined) throw new Error(`"${text}" was not saved`);
  await app.waitForValue(`${QUICK_ADD_FIELD}.value`, '');
  return added;
}

const describeEntry = ({ id: _, updated_at: __, ...rest }: EntryRow) =>
  Object.values(rest).join(', ');

async function checkQuickAdd(app: App): Promise<void> {
  const friday = nextFriday('10:00');
  const text = 'mikro kolokwium pt 10:00';
  await typeInto(app, 'quick-add', text);
  await app.waitForValue(PREVIEW, `${isoDay(friday)}T10:00`);
  const pill = await app.evaluate<string>("document.querySelector('[data-preview]').innerText");
  const reading = await app.evaluate<string>("document.querySelector('[data-reading]').innerText");
  check(
    'the typed line is read while it is typed',
    pill === fridayPill(friday, '10:00', 'pl') && reading.startsWith('Mikroekonomia: Kolokwium'),
    `"${text}" shows "${pill}" and "${reading}"`,
  );
  check('the preview writes nothing', savedEntries().length === 0, 'no row in SQLite');
  await photographStep(app, 'assessments-preview');

  const wrong = 'mikro kolokwium 31.02 10:00';
  await typeInto(app, 'quick-add', wrong);
  await app.waitForValue(PREVIEW, null);
  await app.evaluate(`${QUICK_ADD_FIELD}.focus()`);
  await app.send(KEYS.enter);
  await app.waitForValue(QUICK_ADD, 'rejected');
  const alert = await app.evaluate<{ text: string; problem: string; invalid: string }>(`(() => {
    const alert = document.querySelector('[data-quick-add] [role="alert"]');
    return {
      text: alert.innerText.replace(/\\s+/g, ' '),
      problem: alert.closest('[data-problem]').dataset.problem,
      invalid: ${QUICK_ADD_FIELD}.getAttribute('aria-invalid'),
    };
  })()`);
  check(
    'a line that cannot be read gets an alert with Polish and English examples',
    alert.problem === 'bad-date' &&
      alert.invalid === 'true' &&
      alert.text.includes('mikro kolokwium pt 10:00') &&
      alert.text.includes('stats exam Fri 14:30') &&
      savedEntries().length === 0,
    `"${wrong}": ${alert.text}`,
  );
  await photographStep(app, 'assessments-error');

  const before = Number(query(REVIEW_COUNT)[0]?.total);
  await typeInto(app, 'quick-add', '');
  await app.evaluate(`${QUICK_ADD_FIELD}.focus()`);
  for (const key of [KEYS.z, KEYS.f, KEYS.h, KEYS.space, KEYS.good]) await app.send(key);
  await app.waitForValue(`${QUICK_ADD_FIELD}.value`, 'zfh 3');
  check(
    'keys typed into the quick add are only text',
    Number(query(REVIEW_COUNT)[0]?.total) === before,
    '"zfh 3", 0 new reviews',
  );

  const test = await addEntry(app, text, `${isoDay(friday)}T10:00`);
  check(
    `"${text}" is saved in SQLite`,
    describeEntry(test) === `microeconomics, test, , ${isoDay(friday)}, 10:00, 40, 0`,
    JSON.stringify(test),
  );
  const isFocused = await app.evaluate<boolean>(`document.activeElement === ${QUICK_ADD_FIELD}`);
  check('the field is ready for the next line', isFocused, 'empty and focused');

  await choose(app, 'locale', 'en');
  await typeInto(app, 'quick-add', 'stats exam 31 Feb 14:30');
  await app.click('[data-action="add-entry"]');
  await app.waitForValue(QUICK_ADD, 'rejected');
  const englishAlert = await app.evaluate<string>(
    `document.querySelector('[data-quick-add] [role="alert"]').innerText.replace(/\\s+/g, ' ')`,
  );
  check(
    'the alert speaks English too',
    englishAlert.includes('There is no such day') &&
      englishAlert.includes('mikro kolokwium pt 10:00') &&
      englishAlert.includes('stats exam Fri 14:30'),
    englishAlert,
  );

  const examFriday = nextFriday('14:30');
  await typeInto(app, 'quick-add', 'stats exam Fri 14:30');
  await app.waitForValue(PREVIEW, `${isoDay(examFriday)}T14:30`);
  const englishPill = await app.evaluate<string>(
    "document.querySelector('[data-preview]').innerText",
  );
  const exam = await addEntry(app, 'stats exam Fri 14:30', `${isoDay(examFriday)}T14:30`);
  check(
    '"stats exam Fri 14:30" is saved in SQLite',
    englishPill === fridayPill(examFriday, '14:30', 'en') &&
      describeEntry(exam) === `statistics, exam, , ${isoDay(examFriday)}, 14:30, 60, 0`,
    `"${englishPill}" ${JSON.stringify(exam)}`,
  );
  await choose(app, 'locale', 'pl');

  const others = [
    {
      text: 'stats credit in 9 days 12:15',
      preview: `${isoDay(inDays(9))}T12:15`,
      row: `statistics, credit, , ${isoDay(inDays(9))}, 12:15, 50, 0`,
    },
    {
      text: 'zarządzanie egzamin za 22 dni 9:00 70%',
      preview: `${isoDay(inDays(22))}T09:00`,
      row: `, exam, zarządzanie, ${isoDay(inDays(22))}, 09:00, 70, 0`,
    },
    {
      text: 'stats projekt za 26 dni',
      preview: isoDay(inDays(26)),
      row: `statistics, project, , ${isoDay(inDays(26))}, , 30, 0`,
    },
    {
      text: 'Strategie marketingu internetowego projekt za 33 dni',
      preview: isoDay(inDays(33)),
      row: `, project, Strategie marketingu internetowego, ${isoDay(inDays(33))}, , 30, 0`,
    },
    {
      text: 'oddać esej za 120 dni 15%',
      preview: isoDay(inDays(120)),
      row: `, deadline, oddać esej, ${isoDay(inDays(120))}, , 15, 0`,
    },
  ];
  await typeInto(app, 'quick-add', 'oddać');
  await goTo(app, 'calendar');
  await openTopic(app);
  await goTo(app, 'assessments');
  const kept = await app.evaluate<string>(`${QUICK_ADD_FIELD}.value`);
  check(
    'text typed into the quick add is still there after the calendar, a map and a topic',
    kept === 'oddać',
    `"${kept}"`,
  );
  for (const other of others) {
    const row = await addEntry(app, other.text, other.preview);
    check(`"${other.text}" is saved in SQLite`, describeEntry(row) === other.row, other.row);
  }
}

const noon = (day: string) => new Date(`${day}T12:00:00`).getTime();
const daysUntil = (day: string) => Math.round((noon(day) - noon(isoDay(new Date()))) / 86_400_000);
const urgencyOf = ({ due_date }: EntryRow) => 7 / (7 + daysUntil(due_date));
const momentOf = ({ due_date, due_time }: EntryRow) => `${due_date} ${due_time ?? '24:00'}`;
const isOpen = (entry: EntryRow) =>
  entry.is_completed === 0 && momentOf(entry) >= `${isoDay(new Date())} ${clockNow()}`;

function topicMastery(subjectId: string | null): Map<string, number> | null {
  const subject = query(TABLES.subjects).find(({ id }) => id === subjectId);
  if (subject === undefined) return null;
  const rows = query(TABLES.progress).filter(({ subject_id }) => subject_id === subjectId);
  const topics: { id: string }[] = JSON.parse(String(subject.content)).topics;
  return new Map(
    topics.map(({ id }) => [
      id,
      Number(rows.find(({ card_id }) => card_id === `topic:${id}`)?.mastery ?? 0),
    ]),
  );
}

const RISK_LABELS = { high: '◆ Krytyczne', medium: '▲ Średnie', low: '✓ Niskie' } as const;

/** An entry whose moment has passed carries no risk any more, only the word that it is overdue. */
function riskOf(entry: EntryRow) {
  const mastery = topicMastery(entry.subject_id);
  const mean =
    mastery && [...mastery.values()].reduce((sum, value) => sum + value, 0) / mastery.size;
  const filled = Math.max(1, Math.ceil(8 * Math.sqrt(urgencyOf(entry) * (1 - (mean ?? 0.5)))));
  const risk = filled > 4 ? 'high' : filled > 2 ? 'medium' : 'low';
  return { id: entry.id, risk, filled, label: RISK_LABELS[risk], mean } as const;
}

const byMoment = (a: EntryRow, b: EntryRow) => momentOf(a).localeCompare(momentOf(b));

interface GridRow {
  /** Empty for the entries without a subject in the app. */
  readonly subject: string;
  readonly heading: string;
  readonly exams: readonly string[];
  readonly projects: readonly string[];
}

/** What the table has to show for these rows of SQLite. */
function gridOf(entries: readonly EntryRow[], locale: Locale = 'pl'): GridRow[] {
  const titles = new Map(
    query(TABLES.subjects).map(({ id, content }) => [
      String(id),
      String(JSON.parse(String(content)).title[locale]),
    ]),
  );
  const sorted = [...entries].sort(byMoment);
  const rowOf = ({ subject_id }: EntryRow) =>
    (titles.has(subject_id ?? '') ? subject_id : '') ?? '';
  return [...new Set(sorted.map(rowOf))].map((subject) => {
    const own = sorted.filter((entry) => rowOf(entry) === subject);
    return {
      subject,
      heading: titles.get(subject) ?? { pl: 'Bez przedmiotu', en: 'No subject' }[locale],
      exams: own.filter(({ kind }) => kind !== 'project').map(({ id }) => id),
      projects: own.filter(({ kind }) => kind === 'project').map(({ id }) => id),
    };
  });
}

interface ShownCell {
  readonly column: string;
  readonly ids: string[];
  readonly isBlank: boolean;
  readonly display: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

const SHOWN_GRID = (table: string) => `(() => {
  const table = document.querySelector('${table}');
  const place = (element) => {
    const { left, top, width } = element.getBoundingClientRect();
    return { left, top, width };
  };
  return {
    columns: [...table.tHead.rows[0].cells].map((cell) => ({ name: cell.innerText, ...place(cell) })),
    rows: [...table.tBodies].map((body) => ({
      subject: body.dataset.subjectRow,
      heading: body.querySelector('[scope="rowgroup"]').innerText,
      cells: [...body.querySelectorAll('[data-column]')].map((cell) => ({
        column: cell.dataset.column,
        ids: [...cell.querySelectorAll('[data-entry-id]')].map((entry) => entry.dataset.entryId),
        isBlank: cell.childNodes.length === 0,
        display: getComputedStyle(cell).display,
        ...place(cell),
      })),
    })),
  };
})()`;
const OPEN_TABLE = '.organizer-card > .subject-table';
const COMPLETED_TABLE = '[data-completed] .subject-table';

/** Compares the table on the screen with SQLite, and each of its cells with the heading above it. */
async function checkGrid(
  app: App,
  when: string,
  entries: readonly EntryRow[],
  table = OPEN_TABLE,
): Promise<void> {
  const locale = await app.evaluate<Locale>('document.documentElement.lang');
  const { columns, rows } = await app.evaluate<{
    columns: { name: string; left: number; width: number }[];
    rows: { subject: string; heading: string; cells: ShownCell[] }[];
  }>(SHOWN_GRID(table));
  const expected = gridOf(entries, locale);
  const shown = rows.map(({ subject, heading, cells }) => ({
    subject,
    heading,
    ...Object.fromEntries(cells.map(({ column, ids }) => [column, ids])),
  }));
  const names = { pl: ['Egzaminy', 'Projekty grupowe'], en: ['Exams', 'Group projects'] }[locale];
  const [first, second] = columns;
  const isNear = (a: number | undefined, b: number | undefined) =>
    a !== undefined && b !== undefined && Math.abs(a - b) <= 1;
  const problems = [
    ...(isDeepStrictEqual(shown, expected)
      ? []
      : [`shown ${JSON.stringify(shown)}, not ${JSON.stringify(expected)}`]),
    ...(isDeepStrictEqual(
      columns.map(({ name }) => name),
      names,
    )
      ? []
      : [`the columns are ${columns.map(({ name }) => name)}`]),
    ...(isNear(first?.width, second?.width) ? [] : ['one column is wider']),
    ...rows.flatMap(({ heading, cells }) =>
      cells.flatMap((cell, index) => [
        ...(isNear(cell.left, columns[index]?.left) && isNear(cell.width, columns[index]?.width)
          ? []
          : [`${heading}: ${cell.column} at ${cell.left}, ${cell.width} wide`]),
        ...(isNear(cell.top, cells[0]?.top) ? [] : [`${heading}: ${cell.column} is lower`]),
        ...(cell.isBlank === (cell.ids.length === 0)
          ? []
          : [`${heading}: ${cell.column} is not blank`]),
        ...(cell.display === 'table-cell' ? [] : [`${heading}: ${cell.column} is ${cell.display}`]),
      ]),
    ),
  ];
  checkAll(
    `each subject is one row with its exams and projects in two aligned columns ${when}`,
    expected
      .map(({ heading, exams, projects }) => `${heading} ${exams.length} | ${projects.length}`)
      .join(', '),
    problems,
  );
}

/** Leaves the assessments open. */
async function checkRisks(app: App, when: string): Promise<void> {
  await goTo(app, 'assessments');
  const shown = await app.evaluate<
    { id: string; risk: string; filled: number; all: number; label: string }[]
  >(`[...document.querySelectorAll('[data-entry-id]')]
    .filter((row) => row.closest('[data-completed]') === null)
    .map((row) => ({
      id: row.dataset.entryId,
      risk: row.dataset.risk,
      filled: row.querySelectorAll('[data-segment="filled"]').length,
      all: row.querySelectorAll('[data-segment]').length,
      label: row.querySelector('[data-risk-label]').innerText,
    }))`);
  const saved = savedEntries().filter(isOpen);
  const expected = gridOf(saved)
    .flatMap(({ exams, projects }) => [...exams, ...projects])
    .flatMap((id) => saved.filter((entry) => entry.id === id))
    .map(riskOf);
  const problems = expected.flatMap(({ id, risk, filled, label, mean }, index) => {
    const row = shown[index];
    const isRight =
      row?.id === id &&
      row.risk === risk &&
      row.filled === filled &&
      row.all === 8 &&
      row.label.startsWith(label) &&
      (mean === null || row.label.includes(`${Math.round(mean * 100)}%`));
    return isRight ? [] : [`expected ${risk} ${filled}/8, got ${JSON.stringify(row)}`];
  });
  checkAll(
    `every deadline shows its risk in 8 segments with a glyph, words and the mastery ${when}`,
    shown.map(({ filled, label }) => `${label} (${filled} of 8)`).join(', '),
    shown.length === expected.length ? problems : [`${shown.length} rows, not ${expected.length}`],
  );
  await checkGrid(app, when, saved);
}

/** Overdue ones included. */
const pressingEntries = () =>
  savedEntries()
    .filter((entry) => entry.is_completed === 0 && daysUntil(entry.due_date) <= 7)
    .sort(byMoment);

interface SubjectWarning {
  readonly id: string;
  readonly risk: string | null;
  readonly glyph: string | null;
  readonly label: string | null;
}
const SUBJECT_WARNINGS = `[...document.querySelectorAll('${FIRST_SUBJECT}')].map((row) => {
  const mark = row.querySelector('[data-due-risk]');
  return {
    id: row.dataset.subjectId,
    risk: mark?.dataset.dueRisk ?? null,
    glyph: mark?.innerText.trim() ?? null,
    label: mark?.closest('[aria-label]')?.ariaLabel ?? null,
  };
})`;

/** Lists the subjects whose mark does not follow from what is due in SQLite. */
function wrongWarnings(shown: readonly SubjectWarning[]): string[] {
  const pressing = pressingEntries();
  return shown.flatMap((row) => {
    const due = pressing.filter(({ subject_id }) => subject_id === row.id);
    const isHigh = due.some((entry) => isOpen(entry) && riskOf(entry).risk === 'high');
    const risk = due.length === 0 ? null : isHigh ? 'high' : 'other';
    const glyph = risk === null ? null : isHigh ? '◆' : '▲';
    const isNamed = risk === null || (row.label ?? '').length > 3;
    return row.risk === risk && row.glyph === glyph && isNamed
      ? []
      : [`expected ${risk} ${glyph}, got ${JSON.stringify(row)}`];
  });
}

async function checkBadges(app: App, when: string): Promise<void> {
  const shown = await app.evaluate<string[]>(
    `[...document.querySelectorAll('[data-badge]')]
      .map((badge) => badge.dataset.badge + ' ' + badge.innerText.match(/\\d+/)?.[0])`,
  );
  const count = pressingEntries().length;
  const expected = count === 0 ? [] : [`assessments ${count}`];
  const warnings = await app.evaluate<SubjectWarning[]>(SUBJECT_WARNINGS);
  const problems = wrongWarnings(warnings);
  check(
    `the sidebar counts the pressing assessments alone and marks their subjects ${when}`,
    isDeepStrictEqual(shown, expected) && problems.length === 0,
    problems.length > 0
      ? problems.join(' | ')
      : `${shown.join(', ') || 'no badge'}; ${warnings.map(({ id, glyph }) => `${id} ${glyph ?? 'unmarked'}`).join(', ')}`,
  );
}

async function rateTopic(app: App, subjectId: string, topicId: string): Promise<void> {
  const subject = query(TABLES.subjects).find(({ id }) => id === subjectId);
  const nodes: { id: string; topicId?: string }[] = JSON.parse(String(subject?.content)).mindMap
    .nodes;
  const node = nodes.find((candidate) => candidate.topicId === topicId);
  await openSubject(app, subjectId);
  await setOutline(app, true);
  await app.click(`[role="treeitem"][data-node-id="${node?.id}"]`);
  await app.click('[data-action="read-topic"]');
  await app.waitForScreen('study');
  await app.evaluate(`document.querySelector('[data-action="reveal"]')?.click()`);
  await app.waitForValue(RATINGS_SHOWN, true);
  await app.click('[data-rating="good"]');
  await app.waitForScreen('map');
}

async function checkRatedTopic(app: App): Promise<void> {
  const entry = savedEntries()
    .filter((candidate) => isOpen(candidate) && candidate.subject_id !== null)
    .sort(byMoment)[0];
  const [weakest] = [...(topicMastery(entry?.subject_id ?? null) ?? [])].sort(
    ([, one], [, other]) => one - other,
  );
  if (entry === undefined || entry.subject_id === null || weakest === undefined) {
    throw new Error('No deadline has a subject with topics');
  }
  await checkRisks(app, 'before a topic is rated');
  await photographStep(app, 'assessments');
  const before = riskOf(entry).mean ?? 0;
  await rateTopic(app, entry.subject_id, weakest[0]);
  const after = riskOf(entry).mean ?? 0;
  check(
    'rating a topic raises the mastery that the risk of its deadline follows',
    after > before,
    `${weakest[0]} takes ${entry.subject_id} from ${before.toFixed(3)} to ${after.toFixed(3)}`,
  );
  await checkRisks(app, 'after a topic is rated');
  await photographStep(app, 'assessments-rated');
}

async function checkEntryActions(app: App): Promise<void> {
  const credit = savedEntries().find(({ kind }) => kind === 'credit');
  const exam = savedEntries().find(
    ({ subject_id, kind }) => subject_id === null && kind === 'exam',
  );
  if (credit === undefined || exam === undefined) throw new Error('A deadline is missing');
  const isCompleted = () => savedEntries().find(({ id }) => id === credit.id)?.is_completed;
  const box = `document.querySelector('[data-entry-id="${credit.id}"] [data-action="complete-entry"]')`;
  await goTo(app, 'assessments');
  await app.evaluate(`${box}.focus()`);
  await app.waitForValue(`document.activeElement === ${box}`, true);
  await app.send(DIGITS[2]);
  await app.waitForScreen('calendar');
  check(
    'Command+2 works while a checkbox has the focus',
    isCompleted() === 0,
    'data-screen="calendar", nothing completed',
  );

  await goTo(app, 'assessments');
  await app.evaluate(`${box}.focus()`);
  await app.send(KEYS.space);
  await waitFor('the credit to be completed', isCompleted, (value) => value === 1);
  await app.waitForValue(`${OPEN_ENTRY_IDS}.includes('${credit.id}')`, false);
  await app.waitForValue('document.activeElement.tagName', 'H2');
  check('a completed deadline is saved and leaves the list', true, credit.id);

  const count = savedEntries().length;
  await app.evaluate(
    `document.querySelector('[data-entry-id="${exam.id}"] [data-action="remove-entry"]').focus()`,
  );
  await app.send(KEYS.enter);
  await waitFor(
    'the exam to be deleted',
    () => savedEntries().length,
    (value) => value === count - 1,
  );
  await app.waitForValue('document.activeElement.dataset.action', 'undo-remove');
  await app.send(KEYS.enter);
  const restored = await waitFor(
    'the exam to come back',
    () => savedEntries().find(({ id }) => id === exam.id),
    (row) => row !== undefined,
  );
  await app.waitForValue('document.activeElement.tagName', 'H2');
  check(
    'a deleted deadline can be brought back with the keyboard alone',
    isDeepStrictEqual(restored, exam),
    JSON.stringify(restored),
  );
}

function plusMonth(date: Date, months: number): Date {
  const last = new Date(date.getFullYear(), date.getMonth() + months + 1, 0, 12);
  return new Date(
    last.getFullYear(),
    last.getMonth(),
    Math.min(date.getDate(), last.getDate()),
    12,
  );
}

async function checkCalendar(app: App): Promise<void> {
  const today = inDays(0);
  const weekday = (date: Date) => (date.getDay() + 6) % 7;
  await openCalendar(app);
  await app.evaluate(`document.querySelector('[data-day="${isoDay(today)}"]').focus()`);
  let expected = today;
  const visited: string[] = [];
  const steps: readonly [keyof typeof KEYS, (date: Date) => Date][] = [
    ['right', (date) => inDays(1, date)],
    ['down', (date) => inDays(7, date)],
    ['left', (date) => inDays(-1, date)],
    ['end', (date) => inDays(6 - weekday(date), date)],
    ['home', (date) => inDays(-weekday(date), date)],
    ['pageDown', (date) => plusMonth(date, 1)],
    ['pageUp', (date) => plusMonth(date, -1)],
    ['up', (date) => inDays(-7, date)],
  ];
  for (const [key, move] of steps) {
    expected = move(expected);
    await app.send(KEYS[key]);
    await app.waitForValue(FOCUSED_DAY, isoDay(expected));
    visited.push(`${key} ${isoDay(expected)}`);
  }
  check('the calendar follows the arrow keys, Home, End and Page keys', true, visited.join(', '));

  await app.click('[data-action="calendar-today"]');
  const friday = isoDay(nextFriday('14:30'));
  expected = today;
  await app.evaluate(`document.querySelector('[data-day="${isoDay(today)}"]').focus()`);
  while (isoDay(expected) !== friday) {
    await app.send(KEYS.right);
    expected = inDays(1, expected);
    await app.waitForValue(FOCUSED_DAY, isoDay(expected));
  }
  const marks = await app.evaluate<{ day: string; mark: string; glyph: string }[]>(
    `[...document.querySelectorAll('[data-day][data-mark]')].map((day) => ({
      day: day.dataset.day, mark: day.dataset.mark, glyph: day.innerText.replace(/[\\d\\s]/g, ''),
    }))`,
  );
  const shownDays = await app.evaluate<string[]>(
    "[...document.querySelectorAll('[data-day]')].map((day) => day.dataset.day)",
  );
  const due = savedEntries()
    .filter(isOpen)
    .map(({ due_date }) => due_date);
  const expectedDays = [...new Set(due)].filter((day) => shownDays.includes(day)).sort();
  const agenda = await app.evaluate<string>("document.querySelector('[data-agenda]').innerText");
  check(
    'days with deadlines carry a risk glyph, and the agenda names them',
    isDeepStrictEqual(marks.map(({ day }) => day).sort(), expectedDays) &&
      marks.every(({ mark, glyph }) =>
        glyph.startsWith({ high: '◆', medium: '▲', low: '✓' }[mark] ?? '?'),
      ) &&
      agenda.includes('Statystyka: Egzamin'),
    `${JSON.stringify(marks)} ${agenda.replace(/\s+/g, ' ')}`,
  );
  await photographStep(app, 'calendar');

  await app.click('[data-calendar-view="week"]');
  await app.waitForValue("document.querySelectorAll('[data-day]').length", 7);
  const week = await app.evaluate<string[]>(
    "[...document.querySelectorAll('[data-day]')].map((day) => day.dataset.day)",
  );
  check('the week view shows the chosen week', week.includes(friday), week.join(', '));
  await photographStep(app, 'calendar-week');
}

const CALENDAR_PANEL = "(document.querySelector('[data-panel]')?.dataset.panel ?? null)";
const PANEL_STEP = "(document.querySelector('[data-panel]')?.dataset.step ?? null)";
const CHOSEN_DAY = `document.querySelector('[aria-selected="true"] > [data-day]')?.dataset.day`;
const SAVED_MESSAGE = `(document.querySelector('[data-message]')?.innerText.trim() ?? null)`;
const DUPLICATE_MATCH = "(document.querySelector('[data-duplicate]')?.dataset.duplicate ?? null)";
const TITLE_FIELD = `document.querySelector('[data-action="entry-title"]')`;
const dayCell = (day: string) => `[data-day="${day}"]`;

/** An open form or preview outlives a change of the screen. */
async function closeCalendarPanel(app: App): Promise<void> {
  await app.evaluate(
    `document.querySelector('[data-action="cancel-assessment"], [data-action="cancel-import"]')?.click()`,
  );
  await app.waitForValue(CALENDAR_PANEL, null);
}

/** Days of the next month, which are always ahead and which the calendar shows after one step. */
const nextMonthDay = (day: number) => {
  const month = plusMonth(new Date(), 1);
  return new Date(month.getFullYear(), month.getMonth(), day, 12);
};

const WEEKDAYS = ['Niedz', 'Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob'];
const dayWithYear = (date: Date) =>
  `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS.pl[date.getMonth()]} ${date.getFullYear()}`;

/** A row of SQLite as `describeEntry` writes it, not completed. */
const plainEntry = (
  subject: string | null,
  kind: string,
  note: string,
  date: Date,
  weight: number,
  time: string | null = null,
) => [subject, kind, note, isoDay(date), time, weight, 0].join(', ');

/** The entries that were not there before, in the order of their days. */
const entriesSince = (before: readonly EntryRow[]) =>
  savedEntries().filter(({ id }) => before.every((known) => known.id !== id));

const ENTRY_FORM = `({
  panel: ${CALENDAR_PANEL},
  step: ${PANEL_STEP},
  title: ${TITLE_FIELD}?.value,
  date: document.querySelector('[data-action="entry-date"]')?.value,
  isInTitle: document.activeElement === ${TITLE_FIELD},
  chosen: ${CHOSEN_DAY},
})`;
/** What the calendar shows once the form or the preview is closed. */
const AFTER_PANEL = `({
  panel: ${CALENDAR_PANEL},
  screen: ${SCREEN},
  chosen: ${CHOSEN_DAY},
  focused: ${FOCUSED_DAY},
  message: ${SAVED_MESSAGE},
})`;

async function fillEntry(
  app: App,
  { title, subject, kind }: { title: string; subject: string; kind: string },
): Promise<void> {
  await typeInto(app, 'entry-title', title);
  await chooseOption(app, '[data-action="entry-subject"]', subject);
  await chooseOption(app, '[data-action="entry-kind"]', kind);
}

/** Ends with two entries of the same assessment, on the 15th and the 16th of the next month. */
async function checkDirectEntry(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openCalendar(app);
  await app.click('[data-action="calendar-next"]');
  const day = nextMonthDay(15);
  const empty = readDatabase();
  await waitInFront(app, 'document.hasFocus()', 'document.hasFocus()');
  await clickAt(app, dayCell(isoDay(day)));
  await app.waitForValue(CALENDAR_PANEL, 'entry');
  const opened = await app.evaluate<object>(ENTRY_FORM);
  const fresh = {
    panel: 'entry',
    step: 'typing',
    title: '',
    date: isoDay(day),
    isInTitle: true,
    chosen: isoDay(day),
  };
  check(
    'a mouse click on a day opens the form with its date and the focus in the title, and writes nothing',
    isDeepStrictEqual(opened, fresh) && isDeepStrictEqual(readDatabase(), empty),
    JSON.stringify(opened),
  );
  await photographStep(app, 'calendar-form');
  await app.evaluate(`${TITLE_FIELD}.focus()`);

  for (const key of [KEYS.f, KEYS.z, KEYS.good]) await pressAndSettle(app, key);
  const typed = await app.evaluate<object>(
    `({ ...${ENTRY_FORM}, screen: ${SCREEN}, full: ${IS_FULL} })`,
  );
  await pressAndSettle(app, KEYS.escape);
  const left = await app.evaluate<object>(AFTER_PANEL);
  check(
    'F, Z and 3 are text in the title, and Escape there closes only the form',
    isDeepStrictEqual(typed, { ...fresh, title: 'fz3', screen: 'calendar', full: false }) &&
      isDeepStrictEqual(left, {
        panel: null,
        screen: 'calendar',
        chosen: isoDay(day),
        focused: isoDay(day),
        message: null,
      }) &&
      isDeepStrictEqual(readDatabase(), empty),
    `${JSON.stringify(typed)}, then ${JSON.stringify(left)}`,
  );

  await clickAt(app, '[data-action="add-assessment"]');
  await app.waitForValue(CALENDAR_PANEL, 'entry');
  const byButton = await app.evaluate<object>(ENTRY_FORM);
  check(
    '+ Dodaj zaliczenie opens an empty form for the chosen day',
    isDeepStrictEqual(byButton, fresh),
    JSON.stringify(byButton),
  );

  await fillEntry(app, { title: 'Źródła i łańcuchy', subject: 'statistics', kind: 'test' });
  await clickAt(app, '[data-action="save-assessment"]');
  await app.waitForValue(CALENDAR_PANEL, null);
  await settle(app);
  const added = entriesSince([]).map(describeEntry);
  const after = await app.evaluate<object>(AFTER_PANEL);
  check(
    'the form saves the entry, and the calendar names it and leads the focus back to its day',
    isDeepStrictEqual(added, [plainEntry('statistics', 'test', 'Źródła i łańcuchy', day, 40)]) &&
      isDeepStrictEqual(after, {
        panel: null,
        screen: 'calendar',
        chosen: isoDay(day),
        focused: isoDay(day),
        message: '✓ Dodano: Statystyka: Kolokwium Źródła i łańcuchy',
      }),
    `${added.join(' | ')}, then ${JSON.stringify(after)}`,
  );
  await photographStep(app, 'calendar-form-saved');

  const saved = savedEntries();
  const nextDay = nextMonthDay(16);
  await clickAt(app, dayCell(isoDay(nextDay)));
  await app.waitForValue(CALENDAR_PANEL, 'entry');
  await fillEntry(app, { title: 'zrodla I LANCUCHY', subject: 'statistics', kind: 'test' });
  await clickAt(app, '[data-action="save-assessment"]');
  await app.waitForValue(PANEL_STEP, 'confirming');
  await settle(app);
  const warning = await app.evaluate<object>(`({
    match: ${DUPLICATE_MATCH},
    text: document.querySelector('[data-duplicate]').innerText.replace(/\\s+/g, ' '),
    isAlert: document.querySelector('[data-duplicate]').closest('[role="alert"]') !== null,
    button: document.querySelector('[data-action="save-assessment"]').innerText,
  })`);
  const isKept = isDeepStrictEqual(savedEntries(), saved);
  await photographStep(app, 'calendar-form-duplicate');
  check(
    'an entry a day later, in other case and without Polish letters, is held back with a warning',
    isKept &&
      isDeepStrictEqual(warning, {
        match: 'similar',
        text: `▲ Duplikat Podobne do zapisanego: Statystyka: Kolokwium Źródła i łańcuchy, ${dayWithYear(day)}`,
        isAlert: true,
        button: 'Dodaj mimo to',
      }),
    `${JSON.stringify(warning)}, ${savedEntries().length} entry in SQLite`,
  );

  await clickAt(app, '[data-action="save-assessment"]');
  await app.waitForValue(CALENDAR_PANEL, null);
  const forced = entriesSince(saved).map(describeEntry);
  check(
    'the second press adds the entry anyway',
    isDeepStrictEqual(forced, [plainEntry('statistics', 'test', 'zrodla I LANCUCHY', nextDay, 40)]),
    forced.join(' | '),
  );
}

const DEADLINE_FOLDER = join(ARTIFACTS, 'deadlines');
const deadlineFile = (name: string) => join(DEADLINE_FOLDER, name);

function writeDeadlines(name: string, content: string | Buffer): string {
  mkdirSync(DEADLINE_FOLDER, { recursive: true });
  const path = deadlineFile(name);
  writeFileSync(path, content);
  return path;
}

async function chooseDeadlines(app: App, path: string): Promise<void> {
  await app.send({ command: 'choose', path });
  await app.click('[data-action="choose-text-file"]');
}

interface ShownRow {
  readonly line: number;
  readonly source: string;
  readonly isChecked: boolean;
  readonly date: string;
  readonly subject: string;
  readonly kind: string;
  readonly title: string;
  readonly duplicate: string | null;
  readonly status: string;
}

/** `isChecked` is what both the row and its checkbox say. */
const SHOWN_ROWS = `[...document.querySelectorAll('[data-import-row]')].map((row) => {
  const [choice, date, subject, kind, title, status] = row.cells;
  const text = (element) => element.innerText.replace(/\\s+/g, ' ').trim();
  const { checked } = choice.querySelector('input');
  return {
    line: Number(row.dataset.importRow),
    source: row.dataset.source,
    isChecked: String(checked) === row.dataset.checked ? checked : 'the box and the row differ',
    date: text(date),
    subject: subject.querySelector('select').value,
    kind: text(kind),
    title: text(title.querySelector('p')),
    duplicate: row.querySelector('[data-duplicate]')?.dataset.duplicate ?? null,
    status: text(status),
  };
})`;
const UNREAD_LINES = `[...document.querySelectorAll('[data-unread-line]')].map((line) =>
  [line.dataset.unreadLine, line.dataset.problem, line.innerText.replace(/\\s+/g, ' ').trim()].join(' / '))`;
const IMPORT_BUTTON = `(() => {
  const { innerText, ariaDisabled } = document.querySelector('[data-action="import-entries"]');
  return innerText.trim() + (ariaDisabled === 'true' ? ', off' : '');
})()`;
const HAS_AI_BUTTON = `document.querySelector('[data-action="read-with-ai"]') !== null`;

function wrongRows(shown: readonly ShownRow[], expected: readonly ShownRow[]): string[] {
  const wrong = expected.flatMap((row) => {
    const found = shown.find(({ line }) => line === row.line);
    return isDeepStrictEqual(found, row)
      ? []
      : [`${JSON.stringify(found)} instead of ${JSON.stringify(row)}`];
  });
  return shown.length === expected.length
    ? wrong
    : [...wrong, `${shown.length} rows instead of ${expected.length}`];
}

/**
 * The file a student could have, and what a person reads in it. Nothing here comes from the parser
 * of the app. It needs the two entries of `checkDirectEntry`.
 */
function deadlinesOfStudent() {
  const [d14, d15, d20, d22, d23, d25] = [14, 15, 20, 22, 23, 25].map(nextMonthDay) as [
    Date,
    Date,
    Date,
    Date,
    Date,
    Date,
  ];
  const past = inDays(-20);
  const inPolish = new Intl.DateTimeFormat('pl', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const withMark = (date: Date, mark: string) =>
    [twoDigits(date.getDate()), twoDigits(date.getMonth() + 1), date.getFullYear()].join(mark);
  const lines = [
    'Terminy zaliczeń, semestr zimowy',
    '',
    `${isoDay(d15)} | Statystyka | Kolokwium | Źródła i łańcuchy`,
    `- ${withMark(d14, '.')} – statystyka – kolokwium: zrodla i lancuchy`,
    `2) ${withMark(d20, '/')}; Mikroekonomia; egzamin; popyt i podaż`,
    `* ${inPolish.format(d22)}: projekt - mikroekonomia - rynek kawy`,
    `${d23.getDate()} ${MONTHS.en[d23.getMonth()]} ${d23.getFullYear()}\tStatistics\tquiz\tBayes`,
    `${isoDay(d20)}: MIKROEKONOMIA — Egzamin — Popyt i podaz`,
    `${withMark(past, '.')}, Statystyka, zaliczenie, stare ćwiczenia`,
    `• ${withMark(d25, '.').slice(0, 5)} Historia sztuki - prezentacja: Barok`,
    `31.02.${d15.getFullYear()} | Statystyka | egzamin`,
  ];
  const isNew = { source: 'file', isChecked: true, duplicate: null, status: '✓ Nowe' };
  const repeats = (duplicate: string, status: string) =>
    ({ source: 'file', isChecked: false, duplicate, status: `▲ Duplikat ${status}` }) as const;
  const first = `Statystyka: Kolokwium Źródła i łańcuchy, ${dayWithYear(d15)}`;
  const demand = `Mikroekonomia: Egzamin popyt i podaż, ${dayWithYear(d20)}`;
  const rows: readonly ShownRow[] = [
    {
      ...{ line: 3, date: dayWithYear(d15), subject: 'statistics', kind: 'Kolokwium' },
      title: 'Źródła i łańcuchy',
      ...repeats('exact', `Już zapisane: ${first}`),
    },
    {
      ...{ line: 4, date: dayWithYear(d14), subject: 'statistics', kind: 'Kolokwium' },
      title: 'Zrodla i lancuchy',
      ...repeats('similar', `Podobne do zapisanego: ${first}`),
    },
    {
      ...{ line: 5, date: dayWithYear(d20), subject: 'microeconomics', kind: 'Egzamin' },
      title: 'Popyt i podaż',
      ...isNew,
    },
    {
      ...{ line: 6, date: dayWithYear(d22), subject: 'microeconomics', kind: 'Projekt' },
      title: 'Rynek kawy',
      ...isNew,
    },
    {
      ...{ line: 7, date: dayWithYear(d23), subject: 'statistics', kind: 'Wejściówka' },
      title: 'Bayes',
      ...isNew,
    },
    {
      ...{ line: 8, date: dayWithYear(d20), subject: 'microeconomics', kind: 'Egzamin' },
      title: 'Popyt i podaz',
      ...repeats('exact', `Powtarza linię 5: ${demand}`),
    },
    {
      ...{ line: 9, date: dayWithYear(past), subject: 'statistics', kind: 'Zaliczenie' },
      title: 'Stare ćwiczenia',
      ...isNew,
      ...{ isChecked: false, status: 'Termin już minął' },
    },
    {
      ...{ line: 10, date: dayWithYear(d25), subject: '', kind: 'Projekt' },
      title: 'Historia sztuki - prezentacja: Barok',
      ...isNew,
    },
  ];
  const unread = [
    '1 / no-date / Linia 1 · Terminy zaliczeń, semestr zimowy ▲ Nie ma tu daty.',
    `11 / bad-date / Linia 11 · 31.02.${d15.getFullYear()} | Statystyka | egzamin ▲ Takiego dnia nie ma w kalendarzu.`,
  ];
  /** Line 4 is there because the student checks it by hand. */
  const added = [
    plainEntry('statistics', 'test', 'zrodla i lancuchy', d14, 40),
    plainEntry('microeconomics', 'exam', 'popyt i podaż', d20, 60),
    plainEntry('microeconomics', 'project', 'rynek kawy', d22, 30),
    plainEntry('statistics', 'quiz', 'Bayes', d23, 10),
    plainEntry(null, 'project', 'Historia sztuki - prezentacja: Barok', d25, 30),
  ];
  return { text: `${lines.join('\n')}\n`, lines, rows, unread, added, firstDay: isoDay(d14) };
}

async function checkTextImport(app: App): Promise<void> {
  const { text, lines, rows, unread, added, firstDay } = deadlinesOfStudent();
  const path = writeDeadlines('terminy.txt', text);
  const before = readDatabase();
  await chooseDeadlines(app, path);
  await app.waitForValue(CALENDAR_PANEL, 'import');
  await settle(app);
  const readRows = () => app.evaluate<ShownRow[]>(SHOWN_ROWS);
  checkAll(
    'a .txt file from the open dialog shows a preview with each date, subject, type, title and duplicate',
    `${lines.length} lines, ${rows.length} rows, ${rows.filter(({ duplicate }) => duplicate).length} duplicates and 1 past date unchecked`,
    wrongRows(await readRows(), rows),
  );
  const shown = await app.evaluate<{ unread: string[] }>(`({
    unread: ${UNREAD_LINES},
    button: ${IMPORT_BUTTON},
    ai: ${HAS_AI_BUTTON},
    isOnTitle: document.activeElement.matches('[data-import-title]'),
  })`);
  check(
    'the preview lists the lines it could not read with the reason, writes nothing and offers no AI without a provider',
    isDeepStrictEqual(shown, {
      unread,
      button: 'Dodaj zaznaczone (4)',
      ai: false,
      isOnTitle: true,
    }) && isDeepStrictEqual(readDatabase(), before),
    JSON.stringify(shown),
  );
  await photographStep(app, 'calendar-import');

  const eighth = async () => (await readRows()).find(({ line }) => line === 8);
  const subjectOfEighth = '[data-import-row="8"] [data-action="import-subject"]';
  await chooseOption(app, subjectOfEighth, 'statistics');
  const moved = await eighth();
  await chooseOption(app, subjectOfEighth, 'microeconomics');
  const back = await eighth();
  check(
    'another subject for a row takes its duplicate away, and the first subject brings it back',
    moved?.duplicate === null &&
      moved.isChecked === true &&
      moved.status === '✓ Nowe' &&
      isDeepStrictEqual(
        back,
        rows.find(({ line }) => line === 8),
      ),
    `line 8 in ${moved?.subject}: ${moved?.status}, in ${back?.subject}: ${back?.status}`,
  );

  await clickAt(app, '[data-import-row="4"] [data-action="choose-import-row"]');
  await app.waitForValue(IMPORT_BUTTON, 'Dodaj zaznaczone (5)');
  const stillSame = isDeepStrictEqual(readDatabase(), before);
  await app.click('[data-action="import-entries"]');
  await app.waitForValue(CALENDAR_PANEL, null);
  await settle(app);
  const saved = entriesSince(before.entries as unknown as EntryRow[]).map(describeEntry);
  const after = await app.evaluate<object>(AFTER_PANEL);
  check(
    'only the checked rows are saved, with the duplicate that was checked by hand',
    stillSame &&
      isDeepStrictEqual(saved, added) &&
      isDeepStrictEqual(after, {
        panel: null,
        screen: 'calendar',
        chosen: firstDay,
        focused: firstDay,
        message: '✓ Dodane terminy: 5',
      }),
    `${saved.join(' | ')}, then ${JSON.stringify(after)}`,
  );
  await photographStep(app, 'calendar-imported');

  await checkSameFileAgain(app, path, rows);
}

/** The second time the file is dropped on the calendar. */
async function checkSameFileAgain(
  app: App,
  path: string,
  rows: readonly ShownRow[],
): Promise<void> {
  const before = readDatabase();
  await dropFile(app, path);
  await app.waitForValue(CALENDAR_PANEL, 'import');
  await settle(app);
  const again = await app.evaluate<ShownRow[]>(SHOWN_ROWS);
  const button = await app.evaluate<string>(IMPORT_BUTTON);
  // Every line but the past one, which was never added, is in SQLite now.
  const wrong = again.filter(
    ({ line, duplicate, isChecked, status }) =>
      isChecked !== false ||
      (line === 9
        ? duplicate !== null
        : duplicate !== 'exact' || !status.startsWith('▲ Duplikat Już zapisane: ')),
  );
  checkAll(
    'the same file dropped on the calendar again shows every saved row as an unchecked duplicate',
    `${again.length} rows, ${button}`,
    [
      ...wrong.map((row) => JSON.stringify(row)),
      ...(again.length === rows.length ? [] : [`${again.length} rows`]),
      ...(button === 'Dodaj zaznaczone (0), off' ? [] : [button]),
    ],
  );
  await photographStep(app, 'calendar-import-again');

  await clickAt(app, '[data-import-row="5"] [data-action="choose-import-row"]');
  await app.waitForValue(IMPORT_BUTTON, 'Dodaj zaznaczone (1)');
  await app.click('[data-action="cancel-import"]');
  await app.waitForValue(CALENDAR_PANEL, null);
  await settle(app);
  const focused = await app.evaluate<string>('document.activeElement.dataset.action ?? null');
  check(
    'Cancel closes the preview and writes nothing, even with a row checked',
    isDeepStrictEqual(readDatabase(), before) && focused === 'choose-text-file',
    `SQLite unchanged, focus on ${focused}`,
  );
}

const TEXT_REFUSAL = "(document.querySelector('[data-text-refusal]')?.dataset.textRefusal ?? null)";

async function checkRefusedText(app: App): Promise<void> {
  const line = `${isoDay(nextMonthDay(15))} Statystyka egzamin\n`;
  const files = [
    ['pusty.txt', '', 'empty', 'W tym pliku nie ma żadnego tekstu.'],
    ['za-duzy.txt', line.repeat(Math.ceil((512 * 1024 + 1) / line.length)), 'too-large', '512 KB'],
    ['terminy.md', line, 'not-text', 'To nie jest plik .txt.'],
    ['pusty.txt', '', 'empty', 'W tym pliku nie ma żadnego tekstu.'],
    ['tablica.png', '', 'not-text', 'To nie jest plik .txt.'],
  ] as const;
  const before = readDatabase();
  await openCalendar(app);
  await app.click('[data-action="add-assessment"]');
  await typeInto(app, 'entry-title', 'Szkic');
  const form = await app.evaluate<object>(ENTRY_FORM);
  const problems: string[] = [];
  const said: string[] = [];
  for (const [index, [name, content, refusal, words]] of files.entries()) {
    const path = writeDeadlines(name, content);
    // The second empty file is dropped. A picture dropped on the calendar is for the studio.
    if (index === 3) await dropFile(app, path);
    else await chooseDeadlines(app, path);
    await app.waitForValue(TEXT_REFUSAL, refusal);
    const text = await app.evaluate<string>(
      `document.querySelector('[data-text-refusal] [role="alert"]').innerText.replace(/\\s+/g, ' ')`,
    );
    said.push(`${name}: ${text}`);
    if (!text.startsWith('⚠') || !text.includes(words)) problems.push(`${name} says "${text}"`);
    const kept = await app.evaluate<object>(ENTRY_FORM);
    if (!isDeepStrictEqual({ ...kept, isInTitle: true }, { ...form, isInTitle: true })) {
      problems.push(`the form after ${name}: ${JSON.stringify(kept)}`);
    }
    if (index === 0) await photographStep(app, 'calendar-refused');
  }
  if (!isDeepStrictEqual(readDatabase(), before)) problems.push('SQLite has changed');
  checkAll(
    'an empty file, one over 512 KB and one that is not .txt are refused, and the open form stays',
    said.join(' | '),
    problems,
  );
  await closeCalendarPanel(app);
}

const AI_STEP = "(document.querySelector('[data-ai-step]')?.dataset.aiStep ?? null)";
const AI_TEXT = `document.querySelector('[data-ai-step]').innerText.replace(/\\s+/g, ' ')`;

/** Needs a provider. The app reads the first line of the file, and the mock one of the other two. */
async function checkLinesForAi(app: App, mock: readonly MockRequest[]): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openCalendar(app);
  const oral = nextMonthDay(15);
  const retake = inDays(RETAKE.inDays);
  const unread = [RETAKE.line, 'Dni wolne ogłosi rektor'];
  const text = [`${isoDay(oral)} | Statystyka | egzamin | część ustna`, ...unread].join('\n');
  const before = savedEntries();
  const sent = mock.length;
  await chooseDeadlines(app, writeDeadlines('terminy-dla-ai.txt', text));
  await app.waitForValue(CALENDAR_PANEL, 'import');
  await app.waitForValue(HAS_AI_BUTTON, true);
  await sleep(500);
  const early = mock.length - sent;
  const offer = await app.evaluate<string>(AI_TEXT);
  await photographStep(app, 'calendar-import-offers-ai');
  await clickAt(app, '[data-action="read-with-ai"]');
  await app.waitForValue(AI_STEP, 'done');
  await settle(app);
  const requests = posted(mock.slice(sent));
  const body = requests[0]?.body ?? '';
  check(
    'unread lines go to the model only after a press on the button, and the lines that were read never do',
    early === 0 &&
      requests.length === 1 &&
      offer.includes('Odczytaj z AI (linie: 2)') &&
      unread.every((line) => body.includes(line)) &&
      !body.includes('część ustna'),
    `${early} requests before the press and ${requests.length} after it. ${offer}`,
  );

  const rows = await app.evaluate<ShownRow[]>(SHOWN_ROWS);
  const left = await app.evaluate<string[]>(UNREAD_LINES);
  const said = await app.evaluate<string>(AI_TEXT);
  const isKept = isDeepStrictEqual(savedEntries(), before);
  await photographStep(app, 'calendar-import-from-ai');
  checkAll(
    'a line read by the model is a marked row of the preview, and nothing is saved yet',
    `${rows.map(({ line, source, status }) => `line ${line} from ${source}: ${status}`).join(', ')}. ${said}`,
    [
      ...wrongRows(rows, [
        {
          ...{ line: 1, source: 'file', isChecked: true, date: dayWithYear(oral) },
          ...{ subject: 'statistics', kind: 'Egzamin', title: 'Część ustna' },
          ...{ duplicate: null, status: '✓ Nowe' },
        },
        {
          ...{ line: 2, source: 'ai', isChecked: true, date: `${dayWithYear(retake)} · 09:00` },
          ...{ subject: 'microeconomics', kind: 'Egzamin', title: 'Poprawka' },
          ...{ duplicate: null, status: '◆ Odczytane przez AI, sprawdź' },
        },
      ]),
      ...(left.length === 1 && left[0]?.startsWith('3 / no-date / ') ? [] : left),
      ...(said.includes('Linie odczytane przez AI: 1. Sprawdź je w tabeli.') ? [] : [said]),
      ...(isKept ? [] : ['SQLite has changed']),
    ],
  );

  await app.click('[data-action="import-entries"]');
  await app.waitForValue(CALENDAR_PANEL, null);
  const added = entriesSince(before).map(describeEntry);
  check(
    'the row from the model is saved with the others once the student adds them, without another request',
    isDeepStrictEqual(
      [...added].sort(),
      [
        plainEntry('statistics', 'exam', 'część ustna', oral, 60),
        plainEntry('microeconomics', 'exam', 'Poprawka', retake, 60, '09:00'),
      ].sort(),
    ) && posted(mock.slice(sent)).length === 1,
    added.join(' | '),
  );
}

async function checkDateOfToday(app: App): Promise<void> {
  const parts = new Intl.DateTimeFormat('pl', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(new Date());
  const words = parts.flatMap(({ type, value }) => (type === 'literal' ? [] : [value]));
  const heading = await app.evaluate<string>("document.querySelector('main header').innerText");
  check(
    'the assessments name the day under their title',
    words.every((word) => heading.toLowerCase().includes(word)),
    heading.replace(/\s+/g, ' '),
  );
}

async function checkOrganizer(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await goTo(app, GROUND);
  await checkDateOfToday(app);
  await checkBadges(app, 'without any deadline');
  await photographStep(app, 'assessments-empty');
  await checkQuickAdd(app);
  await checkBadges(app, 'after adding deadlines');
  await checkRatedTopic(app);
  await checkEntryActions(app);
  await checkCalendar(app);
}

async function checkOrganizerAfterRestart(app: App, original: Database): Promise<void> {
  await checkRisks(app, 'after a restart');
  await photographStep(app, 'assessments-after-restart');
  const open = await app.evaluate<string[]>(OPEN_ENTRY_IDS);
  const saved = savedEntries().filter(isOpen);
  check(
    'deadlines, completion and ticks survive a restart',
    saved.length === 6 &&
      isDeepStrictEqual([...open].sort(), saved.map(({ id }) => id).sort()) &&
      isDeepStrictEqual(query(TABLES.entries), original.entries) &&
      original.checks.length > 0 &&
      isDeepStrictEqual(query(TABLES.checks), original.checks),
    `${saved.length} open and ${original.entries.length - saved.length} completed, ${original.checks.length} ticks`,
  );
}

async function checkDueCards(app: App): Promise<void> {
  await openCalendar(app);
  const reviews = await app.evaluate<string>(
    `document.querySelector('[data-day="${isoDay(new Date())}"]').dataset.reviews`,
  );
  const agenda = await app.evaluate<string>("document.querySelector('[data-agenda]').innerText");
  check(
    'the calendar counts the cards that are due today',
    Number(reviews) >= 1 && agenda.includes(`Powtórki: ${reviews}`),
    `data-reviews="${reviews}", ${agenda.replace(/\s+/g, ' ')}`,
  );
}

const EXPORT_VERSION = 9;

interface ExportFile {
  readonly schemaVersion: number;
  readonly exportedAt: string;
  readonly settings: Record<string, string>;
  readonly subjects: { readonly id: string }[];
  readonly progress: { fsrs: { stability: number } }[];
  readonly attempts: object[];
  readonly organizer: { readonly entries: object[]; readonly checks: object[] };
  readonly tutor: { readonly provider: object | null; readonly threads: object[] };
  readonly kbDrafts: object[];
  readonly studySets: object[];
  readonly topics: object[];
  readonly openTests: object[];
}

/** With the macOS virtual key codes of the US layout. */
const KEYS = {
  tab: { command: 'key', text: '\t', code: 48 },
  escape: { command: 'key', text: '\u001b', code: 53 },
  space: { command: 'key', text: ' ', code: 49 },
  z: { command: 'key', text: 'z', code: 6 },
  f: { command: 'key', text: 'f', code: 3 },
  h: { command: 'key', text: 'h', code: 4 },
  down: { command: 'key', text: '\uf701', code: 125 },
  up: { command: 'key', text: '\uf700', code: 126 },
  left: { command: 'key', text: '\uf702', code: 123 },
  right: { command: 'key', text: '\uf703', code: 124 },
  home: { command: 'key', text: '\uf729', code: 115 },
  end: { command: 'key', text: '\uf72b', code: 119 },
  pageUp: { command: 'key', text: '\uf72c', code: 116 },
  pageDown: { command: 'key', text: '\uf72d', code: 121 },
  enter: { command: 'key', text: '\r', code: 36 },
  again: { command: 'key', text: '1', code: 18 },
  hard: { command: 'key', text: '2', code: 19 },
  good: { command: 'key', text: '3', code: 20 },
  easy: { command: 'key', text: '4', code: 21 },
} as const;
/** Command with a digit: the two views, then the first seven subjects. */
const DIGITS = {
  1: { command: 'key', text: '1', code: 18, mod: true },
  2: { command: 'key', text: '2', code: 19, mod: true },
  3: { command: 'key', text: '3', code: 20, mod: true },
  4: { command: 'key', text: '4', code: 21, mod: true },
  5: { command: 'key', text: '5', code: 23, mod: true },
  6: { command: 'key', text: '6', code: 22, mod: true },
  7: { command: 'key', text: '7', code: 26, mod: true },
  8: { command: 'key', text: '8', code: 28, mod: true },
  9: { command: 'key', text: '9', code: 25, mod: true },
} as const;

const EXPORT_STATE = "document.querySelector('[data-export]')?.dataset.export";
const IMPORT_STATE = "document.querySelector('[data-import]')?.dataset.import";

async function exportTo(app: App, path: string): Promise<ExportFile> {
  await goTo(app, 'data');
  await app.click('[data-action="export"]');
  await app.waitForValue(EXPORT_STATE, 'saved');
  return readJson(path);
}

function checkExport(file: ExportFile, database: Database): void {
  const expected = {
    schemaVersion: EXPORT_VERSION,
    exportedAt: file.exportedAt,
    settings: Object.fromEntries(database.settings.map(({ key, value }) => [key, value])),
    subjects: database.subjects.map(({ content }) => JSON.parse(String(content))),
    progress: database.progress.map((row) => ({
      subjectId: row.subject_id,
      cardId: row.card_id,
      mastery: row.mastery,
      reviewCount: row.review_count,
      fsrs: {
        stability: row.fsrs_stability,
        difficulty: row.fsrs_difficulty,
        reviewedAt: row.fsrs_reviewed_at,
      },
    })),
    attempts: database.attempts.map((row) => ({
      subjectId: row.subject_id,
      exerciseId: row.exercise_id,
      answeredAt: row.answered_at,
      variant: row.variant,
      answer: row.answer,
      unit: row.unit,
      outcome: row.outcome,
      hintsUsed: row.hints_used,
      cardId: row.card_id,
    })),
    organizer: {
      entries: database.entries.map((row) => ({
        id: row.id,
        subjectId: row.subject_id,
        kind: row.kind,
        note: row.note,
        date: row.due_date,
        time: row.due_time,
        weight: row.weight,
        isCompleted: row.is_completed === 1,
        updatedAt: row.updated_at,
      })),
      checks: database.checks.map((row) => ({ day: row.day, taskId: row.task_id })),
    },
    tutor: {
      provider:
        database.provider.map(({ provider, model, base_url }) => ({
          provider,
          model,
          baseUrl: base_url,
        }))[0] ?? null,
      threads: database.threads.map((thread) => toThread(thread, database)),
    },
    kbDrafts: database.drafts.map((row) => ({
      id: row.id,
      subjectId: row.subject_id,
      content: JSON.parse(String(row.content)),
      updatedAt: row.updated_at,
    })),
    studySets: database.studySubjects.map((row) => toStudySet(row, database)),
    topics: database.topics.map((row) => toTopic(row, database)),
    openTests: database.openTests.map((row) => toOpenTest(row, database)),
  };
  check('export holds every row', isDeepStrictEqual(file, expected), countRows(database));
}

function toStudySet(subject: Record<string, unknown>, database: Database) {
  const ofSubject = (rows: readonly Record<string, unknown>[]) =>
    rows.filter((row) => row.subject_id === subject.id);
  const contents = (rows: readonly Record<string, unknown>[]) =>
    ofSubject(rows).map(({ content }) => JSON.parse(String(content)));
  return {
    subject: {
      ...JSON.parse(String(subject.content)),
      topics: contents(database.studyTopics),
      glossary: contents(database.studyTerms),
      exercises: contents(database.studyExercises),
    },
    flashcards: ofSubject(database.flashcards).map((row) => ({
      id: row.id,
      topicId: row.topic_id,
      question: { pl: row.question_pl, en: row.question_en },
      answer: { pl: row.answer_pl, en: row.answer_en },
      sourceRef: JSON.parse(String(row.source_ref)),
    })),
    appliedAt: subject.applied_at,
  };
}

function toThread(thread: Record<string, unknown>, { messages, questions }: Database) {
  const ofThread = questions.filter((row) => row.thread_id === thread.id);
  return {
    id: thread.id,
    subjectId: thread.subject_id,
    startedAt: thread.started_at,
    topic:
      thread.topic_id === null ? null : { topicId: thread.topic_id, pinnedAt: thread.pinned_at },
    messages: messages
      .filter((row) => row.thread_id === thread.id)
      .map((row) => ({
        role: row.role,
        request: row.request,
        text: row.text,
        sentAt: row.sent_at,
      })),
    quizzes: [...new Set(ofThread.map((row) => row.asked_at))].map((askedAt) => ({
      askedAt,
      questions: ofThread
        .filter((row) => row.asked_at === askedAt)
        .map((row) => ({
          termId: row.term_id,
          optionIds: JSON.parse(String(row.option_ids)),
          chosenId: row.chosen_id,
        })),
    })),
  };
}

/** Hands the file to the page the way the file picker does. */
async function chooseFile(app: App, name: string, content: string): Promise<void> {
  await app.evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}));
    const input = document.querySelector('main input[type="file"]');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function checkImport(app: App, file: ExportFile, original: Database): Promise<void> {
  const empty = readDatabase();
  check(
    'a new install starts without progress',
    Object.entries(empty).every(([table, rows]) => table === 'subjects' || rows.length === 0),
    countRows(empty),
  );
  await goTo(app, 'data');

  const broken = structuredClone(file);
  for (const { fsrs } of broken.progress.slice(0, 1)) fsrs.stability = -1;
  await chooseFile(app, 'broken.json', JSON.stringify(broken));
  await app.waitForValue(IMPORT_STATE, 'rejected');
  check(
    'a broken file is rejected and writes nothing',
    isDeepStrictEqual(readDatabase(), empty),
    'data-import="rejected", SQLite unchanged',
  );
  const alert = await app.evaluate<{ text: string; hasRiskColor: boolean }>(`(() => {
    const alert = document.querySelector('[role="alert"]');
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--osa-risk-high)';
    const hasRiskColor = getComputedStyle(probe).color === getComputedStyle(alert).color;
    probe.remove();
    return { text: alert.innerText.replace(/\\s+/g, ' '), hasRiskColor };
  })()`);
  check(
    'an error has its own glyph and color',
    alert.text.startsWith('⚠') && alert.hasRiskColor,
    alert.text,
  );

  await chooseFile(app, 'backup.json', JSON.stringify(file));
  await app.waitForValue(IMPORT_STATE, 'ready');
  const preview = await app.evaluate<string[]>(
    `[...document.querySelectorAll('[data-import] td')].map((cell) => cell.innerText)`,
  );
  const expected = [
    ...[0, 0, original.subjects.length],
    ...[original.progress.length, 0, 0],
    ...[original.attempts.length, 0, 0],
    ...[original.openTests.length, 0, 0],
    ...[original.entries.length, 0, 0],
    ...[original.checks.length, 0, 0],
    ...[original.threads.length, 0, 0],
    ...[original.drafts.length, 0, 0],
    ...[original.studySubjects.length, 0, 0],
    ...[original.topics.length, 0, 0],
    ...[original.settings.length + original.provider.length, 0, 0],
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

async function checkRestart(
  app: App,
  saved: Database,
  before: readonly ShownNode[],
): Promise<void> {
  for (const { setting, applied } of CHOICES) {
    const value = await app.evaluate<string>(applied);
    const expected = saved.settings.find(({ key }) => key === setting)?.value;
    check(`${setting} survives a restart`, value === expected, `"${value}"`);
  }
  await goTo(app, 'data');
  const stillOff = await app.evaluate<string>(SINGLE_KEYS_OFF);
  check('single-key shortcuts stay off after a restart', stillOff === 'true', `"${stillOff}"`);
  await openMap(app);
  const after = await readNodes(app);
  check(
    'the state of every point survives a restart',
    isDeepStrictEqual(stateList(after), stateList(before)) &&
      after.some(({ state }) => state === 'mastered') &&
      after.some(({ state }) => state === 'weak'),
    stateList(after.filter(({ state }) => state !== 'untouched')).join(', '),
  );
}

async function checkCancelledExport(app: App): Promise<void> {
  await goTo(app, 'data');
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
 * A deterministic stand-in for an OpenAI-compatible server on loopback. WebKit connects to loopback
 * addresses itself, past the proxy, so this server sees the Tutor's requests and the trap does not.
 */
function toTopic(topic: Record<string, unknown>, database: Database) {
  const ofTopic = (rows: readonly Record<string, unknown>[]) =>
    rows.filter((row) => row.topic_id === topic.id);
  const [map = null] = ofTopic(database.topicMaps).map((row) => ({
    madeBy: row.made_by,
    sources: JSON.parse(String(row.sources)),
    set: {
      subject: JSON.parse(String(row.subject)),
      flashcards: JSON.parse(String(row.flashcards)),
      appliedAt: row.made_at,
    },
  }));
  return {
    id: topic.id,
    subjectId: topic.subject_id,
    label: topic.label,
    title: topic.title,
    position: topic.position,
    updatedAt: topic.updated_at,
    files: ofTopic(database.topicFiles).map((row) => ({
      name: row.name,
      format: row.format,
      pages: JSON.parse(String(row.pages)),
      addedAt: row.added_at,
    })),
    map,
  };
}

function toOpenTest(test: Record<string, unknown>, { openAnswers }: Database) {
  return {
    id: test.id,
    subjectId: test.subject_id,
    locale: test.locale,
    madeBy: test.made_by,
    startedAt: test.started_at,
    finishedAt: test.finished_at,
    answers: openAnswers
      .filter((row) => row.test_id === test.id)
      .map((row) => ({
        question: {
          about: row.about,
          text: row.question,
          reference: row.reference,
          terms: JSON.parse(String(row.terms)),
        },
        text: row.answer,
        grade:
          row.score === null
            ? { by: 'self', verdict: row.verdict }
            : {
                by: 'model',
                score: row.score,
                right: JSON.parse(String(row.strengths)),
                missing: JSON.parse(String(row.gaps)),
              },
      })),
  };
}

const MOCK_PORT = 47812;
const MOCK_ORIGIN = `http://127.0.0.1:${MOCK_PORT}`;
const MOCK_PATH = '/v1/chat/completions';
const MOCK_MODEL = 'mock-tutor-1';
/** `keyAccountOf` in src/domain/tutor/provider.ts. */
const KEY_ACCOUNT = `custom:${MOCK_ORIGIN}`;
/** `TEST_PROMPT` in src/app/tutor-session.ts. */
const TEST_QUESTION = 'Say OK.';
/** The tasks of `BUTTON_STYLES` in src/domain/tutor/build-prompt.ts. */
const BUTTON_TASKS = {
  simpler: 'Explain it again in a simpler way.',
  example: 'Explain it with one worked example.',
  analogy: 'Explain it with one analogy.',
} as const;
type MockRequestKind = keyof typeof BUTTON_TASKS | 'question';

const MOCK_TEXTS: Record<MockRequestKind, LocalizedText> = {
  question: {
    pl: 'W skrócie: {term} to tu najważniejsze pojęcie.',
    en: 'In short: {term} is the key idea here.',
  },
  simpler: {
    pl: 'Prościej: {term} mówi, jak bardzo coś zaskakuje. Czy to jasne?',
    en: 'Put simply: {term} tells how surprising something is. Is that clear?',
  },
  example: {
    pl: 'Przykład: 1. Rzucamy monetą 10 razy. 2. Patrzymy na {term}. 3. Wynik mówi, co dalej.',
    en: 'Example: 1. Toss a coin 10 times. 2. Look at the {term}. 3. The result says what next.',
  },
  analogy: {
    pl: 'Analogia: {term} działa jak czujnik dymu, a ta analogia ma swoje granice.',
    en: 'Analogy: the {term} works like a smoke alarm, and the analogy has its limits.',
  },
};

interface MockRequest {
  readonly method: string;
  readonly path: string;
  readonly host: string;
  /** Holds the API key, so it is only ever compared. */
  readonly authorization: string | null;
  readonly body: string;
}

interface MockAnswer {
  readonly content: string;
  /** The glossary term that the answer names. */
  readonly named: string | null;
}

/** The first words of the prompt in src/domain/kb-intake/prompt.ts. */
const NOTES_TASK = 'You turn course material into notes for a student.';
/** The first words of the prompt in src/domain/course/model-prompt.ts. */
const MAP_TASK = 'You turn the material of a university class into a mind map.';
const asksToRead = (body: string) => body.includes(NOTES_TASK) || body.includes(MAP_TASK);
const materialOf = (body: string): string => {
  const messages: { role: string; content: string }[] = JSON.parse(body).messages;
  const asked = messages.find(({ role }) => role === 'user')?.content ?? '';
  return /<material>\n(.*)\n<\/material>/s.exec(asked)?.[1] ?? '';
};

/** The first words of the prompt in src/domain/organizer/ai-lines.ts. */
const LINES_TASK = "You read dates of assessments from lines of a student's file.";
/** The one line that the mock can read, and what it answers. */
const RETAKE = { line: 'Poprawka z mikroekonomii w drugi wtorek po sesji', inDays: 40 };

/** Leaves out every other line, as the prompt asks for a line without a clear date. */
function readLinesAsked(asked: string): object {
  const today = /^Today is (\d{4}-\d{2}-\d{2})\.$/m.exec(asked)?.[1];
  const [, lines = ''] = /<lines>\n(.*)\n<\/lines>/s.exec(asked) ?? [];
  const date = isoDay(inDays(RETAKE.inDays, new Date(`${today}T12:00:00`)));
  const items = lines.split('\n').flatMap((line) => {
    const [number, text] = line.split(/: (.*)/s);
    if (text !== RETAKE.line) return [];
    const subjectId = /^- (\S+): Mikroekonomia /m.exec(asked)?.[1] ?? null;
    return [
      { line: Number(number), date, time: '09:00', kind: 'exam', subjectId, title: 'Poprawka' },
    ];
  });
  return { items };
}

/** The first words of the three prompts in src/domain/open-test/prompts.ts. */
const QUESTIONS_TASK = 'You write open-ended questions that check how well a student understands';
const CHECKING_TASK = 'You check the questions of an open-ended test before a student gets them';
const COMPARING_TASK = 'You compare the questions of an open-ended test';
const GRADING_TASK = 'You grade the answer of a student to an open-ended question';

/** Makes the mock think about one piece of material until it is told to go on. */
let heldNotes: { readonly startsWith: string; readonly until: Promise<void> } | null = null;

/** The same for a question to the Tutor. */
let heldAnswer: Promise<void> | null = null;

/** Spoils the replies to requests for questions: the server is down, or writes no JSON. */
let questionsFault: 'down' | 'unusable' | null = null;

/** What a model would answer, worked out from the request alone: the same body, the same answer. */
function mockAnswer(body: string): MockAnswer {
  if (body.includes(NOTES_TASK)) {
    return { content: JSON.stringify(notesAbout(materialOf(body))), named: null };
  }
  if (body.includes(MAP_TASK)) {
    return { content: JSON.stringify(mapAbout(materialOf(body))), named: null };
  }
  const messages: { role: string; content: string }[] = JSON.parse(body).messages;
  const system = messages.find(({ role }) => role === 'system')?.content ?? '';
  const last = messages.findLast(({ role }) => role === 'user')?.content ?? '';
  if (system.startsWith(LINES_TASK)) {
    return { content: JSON.stringify(readLinesAsked(last)), named: null };
  }
  const testLocale: Locale = / in English[.,]/.test(system) ? 'en' : 'pl';
  if (system.startsWith(QUESTIONS_TASK)) {
    const count = Number(/^- Write the questions in \w+, up to (\d+) of them/m.exec(system)?.[1]);
    return { content: JSON.stringify(questionsAbout(last, count, testLocale)), named: null };
  }
  if (system.startsWith(CHECKING_TASK) || system.startsWith(COMPARING_TASK))
    return { content: '{"checks":[]}', named: null };
  if (system.startsWith(GRADING_TASK)) {
    return { content: gradeOf(last, testLocale), named: null };
  }
  if (last === TEST_QUESTION) return { content: 'OK', named: null };
  const section = (title: string) =>
    system.split('\n## ').find((part) => part.startsWith(`${title}\n`)) ?? '';
  const locale: Locale = section('Language').includes('English') ? 'en' : 'pl';
  const kind =
    (Object.keys(BUTTON_TASKS) as (keyof typeof BUTTON_TASKS)[]).find((name) =>
      last.includes(BUTTON_TASKS[name]),
    ) ?? 'question';
  const question = (
    kind === 'question' ? last : (/The question was: "(.*)"/.exec(last)?.[1] ?? '')
  ).toLowerCase();
  const topic =
    [...section('Topic ids').matchAll(/^- ([a-z0-9-]+): (.+)$/gm)].find(([, , title = '']) =>
      question.includes(title.toLowerCase()),
    )?.[1] ?? null;
  // A topic ends with the list of its terms, `- term: definition`.
  const blocks = section('Knowledge base').split('\n### ').slice(1);
  const block = topic === null ? blocks[0] : blocks.find((part) => part.includes(`(${topic})`));
  const terms = block?.trimEnd().split('\n\n').at(-1) ?? '';
  const named = /^- (.+?): /.exec(terms)?.[1] ?? null;
  const text = MOCK_TEXTS[kind][locale].replace('{term}', named ?? '');
  return { content: `topic: ${topic ?? 'none'}\n\n${text}`, named };
}

/** The text that the Tutor stores and shows for an answer of the mock. */
const shownAnswer = (body: string) => mockAnswer(body).content.split('\n\n').slice(1).join('\n\n');

async function startMock(requests: MockRequest[]): Promise<HttpServer> {
  const server = createHttpServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', async () => {
      const { method = '', url: path = '', headers } = request;
      requests.push({
        method,
        path,
        host: headers.host ?? '',
        authorization: headers.authorization ?? null,
        body,
      });
      response.setHeader('Access-Control-Allow-Origin', headers.origin ?? '*');
      response.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
      response.setHeader('Access-Control-Allow-Methods', 'POST');
      if (method === 'OPTIONS' && path === MOCK_PATH) {
        response.writeHead(204).end();
        return;
      }
      let answer: MockAnswer | null = null;
      try {
        answer = method === 'POST' && path === MOCK_PATH ? mockAnswer(body) : null;
      } catch {
        answer = null;
      }
      if (answer === null) {
        response.writeHead(400).end();
        return;
      }
      if (heldNotes !== null && asksToRead(body)) {
        if (materialOf(body).startsWith(heldNotes.startsWith)) await heldNotes.until;
      }
      if (!asksToRead(body)) await heldAnswer;
      const fault = body.includes(QUESTIONS_TASK) ? questionsFault : null;
      if (fault === 'down') {
        response.writeHead(503).end();
        return;
      }
      const content = fault === 'unusable' ? 'Nie wiem, o co zapytać.' : answer.content;
      const message = { role: 'assistant', content };
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(MOCK_PORT, '127.0.0.1', resolve);
  });
  return server;
}

const posted = (requests: readonly MockRequest[]) =>
  requests.filter(({ method }) => method === 'POST');

/**
 * Made up for each run, without any prefix that `redactApiKeys` knows, so only the comparison with
 * the saved key can catch it. No hex id or UUID holds these letters.
 */
function madeUpKey(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZghjkmnpqrstuvwxyz';
  return `mmv${Array.from({ length: 40 }, () => letters[randomInt(letters.length)]).join('')}`;
}

/** `ApiKeySecret.isIn` looks for the same pieces. */
const holdsKey = (text: string, key: string) =>
  Array.from({ length: key.length - 7 }, (_, start) => key.slice(start, start + 8)).some((piece) =>
    text.includes(piece),
  );

/** Every file of the app's data, the write-ahead log included, and every table. */
function placesWhere(isIn: (data: Buffer) => boolean): string[] {
  const files = readdirSync(APP_DATA, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'), { readOnly: true });
  try {
    const tables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(({ name }) => String(name));
    return [
      ...files.filter((file) => isIn(readFileSync(file))),
      ...tables
        .filter((table) =>
          isIn(Buffer.from(JSON.stringify(sqlite.prepare(`SELECT * FROM "${table}"`).all()))),
        )
        .map((table) => `table ${table}`),
    ];
  } finally {
    sqlite.close();
  }
}

const placesWithKey = (key: string) =>
  placesWhere((data) => holdsKey(data.toString('latin1'), key));

/** The verify build stores keys under its own identifier, never under the real app's. */
const keychainEntry = (account: string) => ['-s', IDENTIFIER, '-a', account];

/** By the exit code alone. Without `-g` or `-w` the tool prints no secret, and its output is dropped. */
function isInKeychain(account: string): boolean {
  return (
    spawnSync('/usr/bin/security', ['find-generic-password', ...keychainEntry(account)], {
      stdio: 'ignore',
    }).status === 0
  );
}

function deleteFromKeychain(account: string): void {
  spawnSync('/usr/bin/security', ['delete-generic-password', ...keychainEntry(account)], {
    stdio: 'ignore',
  });
}

/**
 * Pastes the key with a real Command+V at the caret, so that no command to the app holds the key and
 * no error message can print it. Puts the user's clipboard back afterwards.
 */
async function pasteKey(app: App, field: string, key: string, caret?: number): Promise<void> {
  const length = await app.evaluate<number>(`${field}.value.length`);
  await app.evaluate(`(() => {
    const field = ${field};
    field.focus();
    field.setSelectionRange(${caret ?? length}, ${caret ?? length});
  })()`);
  const saved = spawnSync('/usr/bin/pbpaste').stdout;
  spawnSync('/usr/bin/pbcopy', { input: key });
  try {
    await app.send(PASTE);
    await app.waitForValue(`${field}.value.length`, length + key.length);
  } finally {
    spawnSync('/usr/bin/pbcopy', { input: saved });
  }
}

const TUTOR_SUBJECT = 'statistics';
const FALLBACK_SUBJECT = 'microeconomics';
const PINNED_BY_MODEL = 'hypothesis-testing';
/** Only `matched` names the title of a topic, and the mock links only such questions to a topic. */
const QUESTIONS = {
  unmatched: {
    pl: 'Jak bardzo rozrzucone są wyniki w mojej próbie?',
    en: 'How spread out are the results in my sample?',
  },
  matched: {
    pl: 'Na czym polega testowanie hipotez i co mówi wartość p?',
    en: 'What is hypothesis testing and what does the p-value say?',
  },
  elsewhere: {
    pl: 'Dlaczego ceny w sklepie rosną zimą?',
    en: 'Why do prices in the shop go up in winter?',
  },
  /** One for each switch between the chat and the page, because a repeated question starts a quiz. */
  toPage: {
    pl: 'Kto decyduje, ile kosztuje bilet na koncert?',
    en: 'Who decides how much a concert ticket is?',
  },
  toChat: {
    pl: 'Czemu chleb w mieście jest droższy niż na wsi?',
    en: 'Why does bread cost more in town than in a village?',
  },
  doubleClick: {
    pl: 'Skąd lodziarnia wie, ile lodów zrobić na lato?',
    en: 'How does an ice cream parlour plan for the summer?',
  },
} satisfies Record<string, LocalizedText>;
const PASTE = { command: 'key', text: 'v', code: 9, mod: true } as const;

const TUTOR_STATUS = "document.querySelector('[data-tutor-status]')?.dataset.tutorStatus";
const TUTOR_VIEW = "document.querySelector('[data-tutor-view]')?.dataset.tutorView";
const EXCHANGE = "document.querySelector('[data-exchange]')?.dataset.exchange";
const MOOD = "document.querySelector('img[data-professor]')?.dataset.professor";
const STATUS_CARD = "document.querySelector('[data-status-card]')?.dataset.statusCard ?? null";
const PINNED = "document.querySelector('[data-pinned-topic]')?.dataset.pinnedTopic ?? null";
const CHIP_KIND = "document.querySelector('[data-chips]')?.dataset.chips ?? null";
const CHIP_IDS =
  "[...document.querySelectorAll('[data-topic-chip]')].map((chip) => chip.dataset.topicChip)";
const MESSAGE_COUNT = "document.querySelectorAll('[data-message]').length";
const QUIZ_POSITION = "document.querySelector('[data-quiz]')?.dataset.position ?? null";
const QUIZ_ANSWERS =
  "[...document.querySelectorAll('[data-quiz-answer]')].map((answer) => answer.dataset.quizAnswer)";
const SUBJECT_PICKER = `document.querySelector('select[data-action="chat-subject"]')`;
const FAILURE = "document.querySelector('[data-tutor-failure]')?.dataset.tutorFailure ?? null";
const KEY_STATUS = "document.querySelector('[data-key-status]')?.dataset.keyStatus";
const KEY_RESULT = "document.querySelector('[data-key-result]')?.dataset.keyResult";
const QUESTION_FIELD = `document.querySelector('[data-action="tutor-question"]')`;
const KEY_FIELD = `document.querySelector('[data-action="api-key"]')`;
const LAST_MESSAGE = 'li[data-message]:last-of-type';
const SHOWN_MESSAGES = `[...document.querySelectorAll('[data-message]')].map((message) => ({
  role: message.dataset.role,
  request: message.dataset.request ?? null,
  sentAt: Number(message.dataset.sentAt),
  text: message.innerText,
}))`;

interface ShownMessage {
  readonly role: string;
  readonly request: string | null;
  readonly sentAt: number;
  readonly text: string;
}

/** A chat that was open keeps its view, so it is closed first. */
async function openTutor(app: App, subjectId: string): Promise<void> {
  await setChat(app, false);
  await openSubject(app, subjectId);
  await setChat(app, true);
  await app.waitForValue(TUTOR_VIEW, 'chat');
}

async function openProfessor(app: App, subjectId: string): Promise<void> {
  await openTutor(app, subjectId);
  await expandChat(app);
}

async function sendQuestion(app: App, text: string): Promise<void> {
  await typeInto(app, 'tutor-question', text);
  await app.click('[data-action="send-question"]');
}

/** Waits for the question and the answer to be on the screen. */
async function askTutor(app: App, text: string): Promise<void> {
  const count = await app.evaluate<number>(MESSAGE_COUNT);
  await sendQuestion(app, text);
  await app.waitForValue(`${MESSAGE_COUNT} === ${count + 2} && ${EXCHANGE} === 'idle'`, true);
}

const threadOf = (subjectId: string) =>
  query(TABLES.threads).find(({ subject_id }) => subject_id === subjectId);
const messagesOf = (subjectId: string) =>
  query(TABLES.messages).filter(({ thread_id }) => thread_id === threadOf(subjectId)?.id);
/** The questions of the subject's latest quiz, in order. */
function latestQuiz(subjectId: string): Record<string, unknown>[] {
  const questions = query(TABLES.questions).filter(
    ({ thread_id }) => thread_id === threadOf(subjectId)?.id,
  );
  const askedAt = Math.max(...questions.map(({ asked_at }) => Number(asked_at)));
  return questions.filter(({ asked_at }) => Number(asked_at) === askedAt);
}

interface Glossary {
  readonly terms: readonly { id: string; term: LocalizedText; definition: LocalizedText }[];
}
const glossaryOf = (subjectId: string): Glossary =>
  readJson(join(STARTER_KB, subjectId, 'glossary.json'));

/** The flow of one student, in Polish, against the mock. Leaves the key saved for the restart. */
async function checkTutor(
  app: App,
  key: string,
  mock: MockRequest[],
  exportPath: string,
): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await goTo(app, 'data');
  const singleKeys = await app.evaluate<string>(
    `document.querySelector('[data-single-keys="true"]').ariaPressed`,
  );
  await openTutor(app, TUTOR_SUBJECT);
  const moods = [await app.evaluate<string>(MOOD)];
  const seeMood = async (mood: string) => {
    await app.waitForValue(MOOD, mood);
    moods.push(mood);
  };
  await checkProviderSettings(app, key, mock);
  await checkTypingGuard(app, singleKeys);
  await checkTopics(app, mock);
  await seeMood('explaining');
  await checkButtons(app, mock);
  await checkTermPopover(app, mock);
  await checkQuiz(app, mock, seeMood);
  check(
    'the Master changes with the state of the Tutor',
    isDeepStrictEqual(moods, ['neutral', 'explaining', 'quiz_challenging', 'encouraging']),
    moods.join(', then '),
  );
  await checkPastedKey(app, key, mock);
  await openTutor(app, FALLBACK_SUBJECT);
  await checkAnswerElsewhere(app);
  await checkConversationMoves(app, mock);
  await checkDoubleClickWhileAsking(app, mock);
  await app.waitForValue(CHIP_KIND, 'fallback');
  await checkTutorExport(app, key, exportPath);
}

async function askAndHold(app: App, text: string): Promise<() => Promise<void>> {
  const count = await app.evaluate<number>(MESSAGE_COUNT);
  let release = () => {};
  heldAnswer = new Promise((resolve) => {
    release = resolve;
  });
  await sendQuestion(app, text);
  await app.waitForValue(EXCHANGE, 'asking');
  return async () => {
    heldAnswer = null;
    release();
    await app.waitForValue(`${MESSAGE_COUNT} === ${count + 2} && ${EXCHANGE} === 'idle'`, true);
  };
}

/** Asks on the map and leaves it before the model has answered. */
async function checkAnswerElsewhere(app: App): Promise<void> {
  const answer = await askAndHold(app, QUESTIONS.elsewhere.pl);
  await goTo(app, 'calendar');
  const waiting = await app.evaluate<string>(EXCHANGE);
  await answer();
  const screen = await app.evaluate<string>(SCREEN);
  check(
    'an answer still arrives after the student has gone to another screen',
    waiting === 'asking' && screen === 'calendar',
    `asked on the map, answered on ${screen}`,
  );
}

const CONVERSATION = `({
  subject: ${TUTOR_VIEW} === 'chat' ? ${SUBJECT_PICKER}?.value ?? null : null,
  view: ${TUTOR_VIEW},
  status: ${TUTOR_STATUS},
  exchange: ${EXCHANGE},
  draft: ${QUESTION_FIELD}?.value ?? null,
  provider: document.querySelector('[data-provider-name]')?.innerText.trim() ?? null,
  model: document.querySelector('[data-action="provider-model"]')?.value ?? null,
  chips: ${CHIP_KIND},
  messages: ${SHOWN_MESSAGES}.map((message) =>
    ({ ...message, text: message.text.replace(/\\s+/g, ' ').trim() })),
})`;

interface ShownConversation {
  readonly draft: string | null;
  readonly model: string | null;
  readonly messages: readonly ShownMessage[];
}

/** Over the calendar, where the floating chat names its subject in the same list as the page. */
async function checkConversationMoves(app: App, mock: MockRequest[]): Promise<void> {
  const sent = mock.length;
  const lost: string[] = [];
  const read = async () => {
    await settle(app);
    return app.evaluate<ShownConversation>(CONVERSATION);
  };
  const compare = async (how: string, before: ShownConversation) => {
    const after = await read();
    if (isDeepStrictEqual(after, before)) return;
    lost.push(`${how}: ${JSON.stringify(after)}, not ${JSON.stringify(before)}`);
  };
  const last = async () => (await read()).messages.at(-1);

  const answerOnPage = await askAndHold(app, QUESTIONS.toPage.pl);
  await typeInto(app, 'tutor-question', 'szkic pytania');
  const asking = await read();
  await expandChat(app);
  await compare('to the page while the model thinks', asking);
  await answerOnPage();
  const onPage = await last();
  await photographStep(app, 'professor-page');
  const answered = await read();
  await leavePage(app, 'calendar');
  await compare('back with the answer', answered);

  await expandChat(app);
  const answerInChat = await askAndHold(app, QUESTIONS.toChat.pl);
  await typeInto(app, 'tutor-question', 'drugi szkic');
  const askingAgain = await read();
  await leavePage(app, 'calendar');
  await compare('back while the model thinks', askingAgain);
  await answerInChat();
  const inChat = await last();
  const draft = await app.evaluate<string>(`${QUESTION_FIELD}.value`);

  await app.click('[data-action="tutor-provider"]');
  await app.waitForValue(KEY_STATUS, 'saved');
  await typeInto(app, 'provider-model', 'szkic-modelu');
  const provider = await read();
  await expandChat(app);
  await compare('to the page with the provider view', provider);
  await leavePage(app, 'calendar');
  await compare('back with the provider view', provider);
  await typeInto(app, 'provider-model', MOCK_MODEL);
  await app.click('[data-action="tutor-chat"]');
  await app.waitForValue(TUTOR_VIEW, 'chat');
  await typeInto(app, 'tutor-question', '');
  checkAll(
    'the page of the Master and the floating chat are one conversation: messages, subject, draft, view and provider form',
    `5 switches over the calendar with ${answered.messages.length} messages, "${answered.draft}" and "${provider.model}"`,
    lost,
  );

  const requests = posted(mock.slice(sent));
  const expected = requests.map(({ body }) => shownAnswer(body));
  const arrived = [onPage, inChat];
  check(
    'a question asked before a switch is answered after it, on the page and in the floating chat',
    requests.length === 2 &&
      draft === 'drugi szkic' &&
      arrived.every(
        (message, index) =>
          message?.role === 'tutor' && message.text.includes(expected[index] ?? '?'),
      ),
    `${requests.length} requests for 2 questions, ${arrived.map((message) => `"${message?.text}"`).join(' and ')}, "${draft}" kept`,
  );
}

/** The first click of the two is one on an open chat, which alone would close it and stop the answer. */
async function checkDoubleClickWhileAsking(app: App, mock: MockRequest[]): Promise<void> {
  const sent = mock.length;
  const answer = await askAndHold(app, QUESTIONS.doubleClick.pl);
  await doubleClickCorner(app);
  await app.waitForScreen('professor');
  await sleep(CORNER_CLICK_MS);
  const [screen, exchange] = await app.evaluate<string[]>(`[${SCREEN}, ${EXCHANGE}]`);
  await answer();
  const requests = posted(mock.slice(sent)).length;
  check(
    'a double click on the Master leaves the answer of an open chat on its way',
    screen === 'professor' && exchange === 'asking' && requests === 1,
    `${exchange} on the ${screen} page, answered by ${requests} request`,
  );
  await leavePage(app, 'calendar');
}

async function checkProviderSettings(app: App, key: string, mock: MockRequest[]): Promise<void> {
  await app.waitForValue(TUTOR_STATUS, 'off');
  await app.click('[data-action="tutor-provider"]');
  await app.waitForValue(TUTOR_VIEW, 'provider');
  await app.click('[data-provider-choice="custom"]');
  await app.waitForValue(
    `document.querySelector('[data-provider-choice="custom"]').ariaPressed`,
    'true',
  );
  await typeInto(app, 'provider-base-url', `${MOCK_ORIGIN}/v1`);
  await typeInto(app, 'provider-model', MOCK_MODEL);
  await app.click('[data-action="save-provider"]');
  await app.waitForValue("document.querySelector('[data-provider-saved]') !== null", true);
  const [row, ...more] = query(TABLES.provider);
  check(
    'the provider chosen in the Tutor is saved in SQLite',
    more.length === 0 &&
      row?.provider === 'custom' &&
      row.model === MOCK_MODEL &&
      row.base_url === `${MOCK_ORIGIN}/v1`,
    JSON.stringify(row),
  );

  await app.waitForValue(KEY_STATUS, 'missing');
  const type = await app.evaluate<string>(`${KEY_FIELD}.type`);
  await pasteKey(app, KEY_FIELD, key);
  const isPasted = (await app.evaluate<string>(`${KEY_FIELD}.value`)) === key;
  await app.click('[data-action="save-key"]');
  await app.waitForValue(KEY_RESULT, 'saved');
  await app.waitForValue(KEY_STATUS, 'saved');
  const isCleared = (await app.evaluate<string>(`${KEY_FIELD}.value`)) === '';
  const leaks = placesWithKey(key);
  check(
    'a key without a known prefix is pasted masked, saved in the keychain and nowhere in SQLite',
    type === 'password' && isPasted && isCleared && isInKeychain(KEY_ACCOUNT) && leaks.length === 0,
    `type="${type}", keychain entry for ${KEY_ACCOUNT}, ${
      leaks.length === 0 ? 'no 8-character piece in the app data' : `pieces in ${leaks.join(', ')}`
    }`,
  );
  await photographStep(app, 'tutor-provider');

  const sent = mock.length;
  await app.click('[data-action="test-connection"]');
  await app.waitForValue("document.querySelector('[data-test-result]').dataset.testResult", 'ok');
  const tests = posted(mock.slice(sent));
  const hasKey = tests[0]?.authorization === `Bearer ${key}`;
  check(
    'Test connection reaches the mock with the saved key',
    tests.length === 1 && hasKey && tests[0]?.body.includes(TEST_QUESTION) === true,
    `${tests.length} request, Authorization ${hasKey ? 'holds' : 'lacks'} the key from the keychain`,
  );
}

/** Bare shortcuts stay off in both text fields of the Tutor, though they act on the map below it. */
async function checkTypingGuard(app: App, singleKeys: string): Promise<void> {
  const progress = query(TABLES.progress);
  const typed = [KEYS.again, KEYS.hard, KEYS.good, KEYS.easy, KEYS.f, KEYS.z, KEYS.h, KEYS.space];
  const places: string[] = [];
  for (const { field, action, view } of [
    { field: KEY_FIELD, action: 'api-key', view: 'provider' },
    { field: QUESTION_FIELD, action: 'tutor-question', view: 'chat' },
  ]) {
    if ((await app.evaluate<string>(TUTOR_VIEW)) !== view) {
      await app.click(`[data-action="tutor-${view === 'chat' ? 'chat' : 'provider'}"]`);
      await app.waitForValue(TUTOR_VIEW, view);
    }
    await app.evaluate(`${field}.focus()`);
    for (const key of typed) await app.send(key);
    await app.waitForValue(`${field}.value`, '1234fzh ');
    places.push(
      `${await app.evaluate<string>("document.querySelector('main').dataset.screen")}/${await app.evaluate<string>(TUTOR_VIEW)}`,
    );
    await typeInto(app, action, '');
  }
  await app.waitForValue(TUTOR_STATUS, 'ready');
  // A click with the real mouse gives the focus to no button in WebKit.
  for (const target of ['[data-action="send-question"]', '.chat-title']) {
    await clickAt(app, target);
    for (const key of [KEYS.f, KEYS.z]) await pressAndSettle(app, key);
    const isInChat = await app.evaluate<boolean>(
      "document.activeElement.closest('[data-chat-panel]') !== null",
    );
    places.push(`${target} ${isInChat ? 'keeps' : 'loses'} the focus in the chat`);
    if ((await app.evaluate<number>(COVERED_COUNT)) > 0)
      places.push(`Z after ${target} covers the map`);
  }
  const covered = await app.evaluate<number>(COVERED_COUNT);
  const isBranch = await app.evaluate<string>(
    `document.querySelector('[data-action="focus"]').ariaPressed`,
  );
  check(
    'keys typed into the API key, the question or a clicked chat never reach the map',
    singleKeys === 'true' &&
      isDeepStrictEqual(places, [
        'map/provider',
        'map/chat',
        '[data-action="send-question"] keeps the focus in the chat',
        '.chat-title keeps the focus in the chat',
      ]) &&
      covered === 0 &&
      isBranch === 'false' &&
      isDeepStrictEqual(query(TABLES.progress), progress),
    `single-key shortcuts on, "1234fzh " in both fields, ${places.join(' and ')}, the map as before, 0 new reviews`,
  );
}

async function checkTopics(app: App, mock: MockRequest[]): Promise<void> {
  await askTutor(app, QUESTIONS.unmatched.pl);
  const answer = mockAnswer(posted(mock).at(-1)?.body ?? '{}').content;
  const kind = await app.evaluate<string | null>(CHIP_KIND);
  const ids = await app.evaluate<string[]>(CHIP_IDS);
  const pinnedBefore = await app.evaluate<string | null>(PINNED);
  const savedBefore = threadOf(TUTOR_SUBJECT)?.topic_id;
  await photographStep(app, 'tutor-fallback');
  const chosen = ids.find((id) => id !== PINNED_BY_MODEL) ?? '';
  await app.click(`[data-topic-chip="${chosen}"]`);
  await app.waitForValue(PINNED, chosen);
  const saved = await waitFor(
    'the pinned topic to be saved',
    () => threadOf(TUTOR_SUBJECT)?.topic_id,
    (id) => id === chosen,
  );
  check(
    'an unmatched question offers 2 or 3 topics, and a click pins one',
    answer.startsWith('topic: none\n') &&
      kind === 'fallback' &&
      ids.length >= 2 &&
      ids.length <= 3 &&
      pinnedBefore === null &&
      savedBefore === null,
    `${ids.join(', ')}; ${chosen} is pinned and tutor_threads.topic_id = "${saved}"`,
  );

  await askTutor(app, QUESTIONS.matched.pl);
  await app.waitForValue(PINNED, PINNED_BY_MODEL);
  const related = await app.evaluate<string | null>(CHIP_KIND);
  const topicId = threadOf(TUTOR_SUBJECT)?.topic_id;
  check(
    'a question the model links to a topic pins that topic',
    topicId === PINNED_BY_MODEL && related === 'related',
    `tutor_threads.topic_id = "${topicId}", the other topics become ${related} chips`,
  );
  await photographStep(app, 'tutor-pinned');
}

async function checkButtons(app: App, mock: MockRequest[]): Promise<void> {
  const problems: string[] = [];
  for (const [request, task] of Object.entries(BUTTON_TASKS)) {
    const sent = mock.length;
    const count = await app.evaluate<number>(MESSAGE_COUNT);
    await app.click(`[data-action="ask-${request}"]`);
    await app.waitForValue(`${MESSAGE_COUNT} === ${count + 2} && ${EXCHANGE} === 'idle'`, true);
    const requests = posted(mock.slice(sent));
    const body = requests[0]?.body ?? '{}';
    const asked: string =
      JSON.parse(body).messages?.findLast(({ role }: { role: string }) => role === 'user')
        ?.content ?? '';
    const answer = shownAnswer(body);
    const [question, reply] = messagesOf(TUTOR_SUBJECT).slice(-2);
    const [shownQuestion, shownReply] = (await app.evaluate<ShownMessage[]>(SHOWN_MESSAGES)).slice(
      -2,
    );
    const isRight =
      requests.length === 1 &&
      asked.includes(task) &&
      question?.role === 'student' &&
      question.request === request &&
      reply?.role === 'tutor' &&
      reply.text === answer &&
      shownQuestion?.request === request &&
      shownReply?.role === 'tutor' &&
      shownReply.text.includes(answer);
    if (!isRight) {
      problems.push(
        `${request}: ${requests.length} requests, saved ${question?.request} then ${reply?.role}`,
      );
    }
  }
  checkAll(
    'Prościej, Na przykładzie and Analogia send their instructions and show the answers',
    'each one request with its task, a student message with its request, the answer shown',
    problems,
  );
  await photographStep(app, 'tutor-analogy');
}

async function checkTermPopover(app: App, mock: MockRequest[]): Promise<void> {
  const named = mockAnswer(posted(mock).at(-1)?.body ?? '{}').named;
  const term = glossaryOf(TUTOR_SUBJECT).terms.find(({ term: { pl } }) => pl === named);
  if (term === undefined) throw new Error(`The mock named no term of the glossary: ${named}`);
  const chip = `document.querySelector('${LAST_MESSAGE} [data-term-chip="${term.id}"]')`;
  const popover = `document.querySelector('[data-term-popover="${term.id}"]')`;
  await app.waitForValue(`${chip} !== null`, true);
  const center = await app.evaluate<{ x: number; y: number }>(`(() => {
    window.__chip = ${chip};
    window.__chip.scrollIntoView({ block: 'center' });
    const { x, y, width, height } = window.__chip.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  await app.send({ command: 'click', ...center });
  await app.waitForValue(`${popover} !== null`, true);
  const opened = await app.evaluate<{
    expanded: string;
    controls: boolean;
    role: string;
    focused: boolean;
    text: string;
  }>(`(() => {
    const box = ${popover};
    return {
      expanded: window.__chip.ariaExpanded,
      controls: window.__chip.getAttribute('aria-controls') === box.id,
      role: box.getAttribute('role'),
      focused: box.contains(document.activeElement),
      text: box.innerText,
    };
  })()`);
  await photographStep(app, 'tutor-term');
  await app.evaluate(`${popover}.focus()`);
  await app.send(KEYS.escape);
  await app.waitForValue(`${popover} === null`, true);
  const isBack = await app.evaluate<boolean>(
    `document.activeElement === window.__chip && window.__chip.ariaExpanded === 'false'`,
  );
  check(
    'a term in an answer opens its definition, and Escape closes it and returns the focus',
    opened.expanded === 'true' &&
      opened.controls &&
      opened.role === 'dialog' &&
      opened.focused &&
      opened.text.includes(term.definition.pl) &&
      isBack,
    `${term.id}: aria-expanded ${opened.expanded}, focus ${opened.focused ? 'in' : 'outside'} the popover, then ${isBack ? 'back on' : 'away from'} the term`,
  );
}

async function checkQuiz(
  app: App,
  mock: MockRequest[],
  seeMood: (mood: string) => Promise<void>,
): Promise<void> {
  const startedAt = Date.now();
  const sent = mock.length;
  const progress = query(TABLES.progress).length;
  await sendQuestion(app, QUESTIONS.matched.pl);
  await app.waitForValue(QUIZ_POSITION, '0');
  await seeMood('quiz_challenging');
  const [first, ...rest] = latestQuiz(TUTOR_SUBJECT);
  check(
    'asking an answered question again starts a quiz and asks the model nothing',
    mock.length === sent && first !== undefined,
    `${rest.length + 1} questions on ${[first, ...rest].map((question) => question?.term_id).join(', ')}, 0 requests`,
  );
  await photographStep(app, 'tutor-quiz');

  const options: string[] = JSON.parse(String(first?.option_ids ?? '[]'));
  const wrong = options.find((id) => id !== first?.term_id);
  await app.click(`[data-quiz-option="${wrong}"]`);
  await app.waitForValue(QUIZ_ANSWERS, ['wrong']);
  const card = `term:${first?.term_id}`;
  const row = await waitFor(
    `the review of ${card}`,
    () =>
      query(TABLES.progress).find(
        ({ subject_id, card_id }) => subject_id === TUTOR_SUBJECT && card_id === card,
      ),
    (found) => found !== undefined,
  );
  check(
    'a wrong quiz answer is saved as an Again review of its term',
    isReviewed(row, 1, startedAt) &&
      isNear(Number(row?.mastery), masteryAfter(0.2, false)) &&
      latestQuiz(TUTOR_SUBJECT)[0]?.chosen_id === wrong,
    JSON.stringify(row),
  );
  await photographStep(app, 'tutor-quiz-wrong');

  for (const [index, question] of rest.entries()) {
    await app.click(`[data-quiz-option="${question.term_id}"]`);
    await app.waitForValue(QUIZ_POSITION, index === rest.length - 1 ? 'done' : String(index + 2));
  }
  await seeMood('encouraging');
  const answers = await app.evaluate<string[]>(QUIZ_ANSWERS);
  check(
    'a finished quiz shows every answer, and right answers add no review',
    isDeepStrictEqual(answers, ['wrong', ...rest.map(() => 'right')]) &&
      latestQuiz(TUTOR_SUBJECT).every(({ chosen_id }) => chosen_id !== null) &&
      query(TABLES.progress).length === progress + 1,
    `${answers.join(', ')}, data-position="done"`,
  );
  await photographStep(app, 'tutor-quiz-done');
}

/** Nothing of this is photographed, because the field holds the key. */
async function checkPastedKey(app: App, key: string, mock: MockRequest[]): Promise<void> {
  const sent = mock.length;
  const messages = query(TABLES.messages).length;
  const question = async () => app.evaluate<string>(`${QUESTION_FIELD}.value`);
  await typeInto(app, 'tutor-question', '');
  await pasteKey(app, QUESTION_FIELD, key);
  const isPasted = (await question()) === key;
  await app.click('[data-action="send-question"]');
  await app.waitForValue(FAILURE, 'pasted-key');
  const [before, after] = ['Czy mój klucz ', ' jest poprawny?'];
  await typeInto(app, 'tutor-question', before + after);
  await app.waitForValue(FAILURE, null);
  await pasteKey(app, QUESTION_FIELD, key, before.length);
  const isInside = (await question()) === before + key + after;
  await app.click('[data-action="send-question"]');
  await app.waitForValue(FAILURE, 'pasted-key');
  const leaks = placesWithKey(key);
  await typeInto(app, 'tutor-question', '');
  check(
    'a pasted API key and a sentence with it are blocked before they are saved or sent',
    isPasted &&
      isInside &&
      mock.length === sent &&
      query(TABLES.messages).length === messages &&
      leaks.length === 0,
    `Command+V ${isPasted && isInside ? 'pasted' : 'did not paste'} the key alone and in a sentence, data-tutor-failure="pasted-key" twice, ${mock.length - sent} requests, ${query(TABLES.messages).length - messages} new messages, ${leaks.length} places with a piece of the key`,
  );
}

async function checkTutorExport(app: App, key: string, path: string): Promise<void> {
  const file = await exportTo(app, path);
  const database = readDatabase();
  const expected = {
    provider: { provider: 'custom', model: MOCK_MODEL, baseUrl: `${MOCK_ORIGIN}/v1` },
    threads: database.threads.map((thread) => toThread(thread, database)),
  };
  const hasKey = holdsKey(readFileSync(path, 'utf8'), key);
  check(
    'the export holds the provider and every thread, and no piece of the API key',
    file.schemaVersion === EXPORT_VERSION && isDeepStrictEqual(file.tutor, expected) && !hasKey,
    `${database.threads.length} threads, ${database.messages.length} messages, ${database.questions.length} quiz questions`,
  );
}

async function checkTutorAfterRestart(app: App, saved: Database): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openTutor(app, TUTOR_SUBJECT);
  await app.waitForValue(QUIZ_POSITION, 'done');
  const thread = saved.threads.find(({ subject_id }) => subject_id === TUTOR_SUBJECT);
  const expected = saved.messages
    .filter(({ thread_id }) => thread_id === thread?.id)
    .map(({ role, request, sent_at }) => ({ role, request, sentAt: sent_at }));
  const shown = (await app.evaluate<ShownMessage[]>(SHOWN_MESSAGES)).map(
    ({ role, request, sentAt }) => ({ role, request, sentAt }),
  );
  const pinned = await app.evaluate<string | null>(PINNED);
  const answers = await app.evaluate<string[]>(QUIZ_ANSWERS);
  await photographStep(app, 'tutor-after-restart');
  await app.click('[data-action="tutor-provider"]');
  await app.waitForValue(KEY_STATUS, 'saved');
  check(
    'the thread, its topic, the quiz answers and the saved key survive a restart',
    isDeepStrictEqual(shown, expected) &&
      pinned === thread?.topic_id &&
      answers.length === latestQuiz(TUTOR_SUBJECT).length &&
      answers.includes('wrong'),
    `${shown.length} messages, pinned ${pinned}, quiz ${answers.join(' ')}, data-key-status="saved"`,
  );
}

async function checkRemoveKey(app: App): Promise<void> {
  await openTutor(app, TUTOR_SUBJECT);
  await app.click('[data-action="tutor-provider"]');
  await app.waitForValue(KEY_STATUS, 'saved');
  await app.click('[data-action="remove-key"]');
  await app.waitForValue(KEY_RESULT, 'removed');
  await app.waitForValue(KEY_STATUS, 'missing');
  check(
    'Remove key deletes the key from the keychain',
    !isInKeychain(KEY_ACCOUNT),
    `no entry for ${KEY_ACCOUNT}`,
  );
}

/** Without a provider the Tutor is off, and says so calmly. */
async function checkTutorOff(app: App): Promise<void> {
  await setChat(app, false);
  await openSubject(app, TUTOR_SUBJECT);
  await clickAt(app, CORNER);
  await app.waitForValue(HAS_CHAT, true);
  const read = () =>
    app.evaluate<object>(`({
      status: ${TUTOR_STATUS},
      card: ${STATUS_CARD},
      failure: ${FAILURE},
      mood: ${MOOD},
      canAsk: ${QUESTION_FIELD} !== null,
    })`);
  const inChat = await read();
  await expandChat(app);
  const onPage = await read();
  const off = { status: 'off', card: 'off', failure: null, mood: 'neutral', canAsk: false };
  check(
    'a mouse click on the Master opens the Tutor, which is off and calm without a provider, also on its page',
    isDeepStrictEqual([inChat, onPage], [off, off]) && query(TABLES.provider).length === 0,
    JSON.stringify(inChat),
  );
}

function checkMockTraffic(
  who: string,
  mock: readonly MockRequest[],
  trapped: readonly string[],
): void {
  const host = `127.0.0.1:${MOCK_PORT}`;
  const elsewhere = mock.filter(
    ({ method, path, host: to }) =>
      !['OPTIONS', 'POST'].includes(method) || path !== MOCK_PATH || to !== host,
  );
  const posts = posted(mock).length;
  checkAll(
    `every request of ${who} went to the loopback mock and nowhere else`,
    `${posts} POST and ${mock.length - posts} OPTIONS to ${MOCK_ORIGIN}${MOCK_PATH}, none at the trap`,
    [
      ...elsewhere.map(({ method, path, host: to }) => `${method} ${to}${path}`),
      ...trapped.map((request) => `the trap caught ${request}`),
    ],
  );
}

/** Each opens a state of the Tutor again in every layout, so they run in this order. */
const TUTOR_VIEWS: readonly View[] = [
  {
    name: 'tutor-provider',
    open: async (app) => {
      await openTutor(app, TUTOR_SUBJECT);
      await app.click('[data-action="tutor-provider"]');
      await app.waitForValue(KEY_STATUS, 'saved');
    },
  },
  {
    name: 'tutor-fallback',
    open: async (app) => {
      await openTutor(app, FALLBACK_SUBJECT);
      await app.waitForValue(CHIP_KIND, 'fallback');
    },
  },
  {
    name: 'map-chat',
    open: async (app) => {
      await openTutor(app, TUTOR_SUBJECT);
      const locale = await app.evaluate<Locale>('document.documentElement.lang');
      await askTutor(app, QUESTIONS.matched[locale]);
      await app.waitForValue(CHIP_KIND, 'related');
    },
  },
  {
    name: 'tutor-term',
    open: async (app) => {
      await app.click(`${LAST_MESSAGE} [data-term-chip]`);
      await app.waitForValue("document.querySelector('[data-term-popover]') !== null", true);
    },
  },
  {
    name: 'tutor-quiz',
    open: async (app) => {
      await openTutor(app, TUTOR_SUBJECT);
      const locale = await app.evaluate<Locale>('document.documentElement.lang');
      await sendQuestion(app, QUESTIONS.matched[locale]);
      await app.waitForValue(QUIZ_POSITION, '0');
    },
  },
  {
    name: 'tutor-quiz-done',
    open: async (app) => {
      const questions = latestQuiz(TUTOR_SUBJECT);
      for (const [index, { term_id }] of questions.entries()) {
        await app.click(`[data-quiz-option="${term_id}"]`);
        await app.waitForValue(
          QUIZ_POSITION,
          index === questions.length - 1 ? 'done' : String(index + 1),
        );
      }
    },
  },
  {
    name: 'professor',
    open: async (app) => {
      await openProfessor(app, FALLBACK_SUBJECT);
      await app.waitForValue(CHIP_KIND, 'fallback');
    },
  },
  {
    name: 'professor-provider',
    open: async (app) => {
      await openProfessor(app, TUTOR_SUBJECT);
      await app.click('[data-action="tutor-provider"]');
      await app.waitForValue(KEY_STATUS, 'saved');
    },
  },
];

/** The sprites of the sheet, from left to right. */
const MOODS = ['neutral', 'explaining', 'encouraging', 'quiz_challenging'] as const;
const SPRITE_SIZE = 64;

/** What the Master is called on the screen and by a screen reader. */
const NAMES = {
  pl: {
    heading: 'Mistrz AI',
    open: 'Rozmowa z Mistrzem',
    moods: {
      neutral: 'Mistrz czeka na pytanie',
      explaining: 'Mistrz tłumaczy',
      encouraging: 'Mistrz chwali postęp',
      quiz_challenging: 'Mistrz sprawdza w quizie',
    },
  },
  en: {
    heading: 'Master AI',
    open: 'Chat with the Master',
    moods: {
      neutral: 'The Master waits for a question',
      explaining: 'The Master explains',
      encouraging: 'The Master praises your progress',
      quiz_challenging: 'The Master quizzes you',
    },
  },
} satisfies Record<Locale, object>;

/** Nothing on these may end up under the Master. */
const SCROLLED_SCREENS: readonly Screen[] = ['assessments', 'topics', 'open-test'];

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
  const toTarget = (element) => element.closest('label') ?? element;
  const controls = () =>
    [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [role="treeitem"]')]
      .map(toTarget)
      .filter(isVisible);
  const tabStops = () => controls().filter((element) =>
    (element.tabIndex >= 0 || element.localName === 'label') && !element.matches(':disabled'));
  const isOnCanvas = (element) => element.closest('[data-canvas]') !== null;
  const points = () => [...document.querySelectorAll('[data-map-node]')];
  const areTooClose = (a, b) => {
    const [one, other] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    return (
      one.left - other.right < 7.99 && other.left - one.right < 7.99 &&
      one.top - other.bottom < 7.99 && other.top - one.bottom < 7.99
    );
  };
  const isCut = (point) =>
    point.scrollHeight > point.clientHeight + 1 ||
    [...point.children].some((part) => part.scrollWidth > part.clientWidth + 1);
  const hasWrongEdge = (line) => {
    const { stroke, strokeWidth } = getComputedStyle(line);
    return stroke !== resolveColor('--osa-border-default') || strokeWidth !== '2px';
  };
  const ratingProblems = () => {
    const boxes = [...document.querySelectorAll('[data-rating]')].map((button) => button.getBoundingClientRect());
    const wrong = boxes.filter(({ height }) => Math.abs(height - 56) > 0.01).map(({ height }) => \`height \${height}\`);
    const gaps = boxes.slice(1).map((box, index) => box.left - boxes[index].right).filter((gap) => gap < 7.99);
    return [...wrong, ...gaps.map((gap) => \`gap \${gap}\`)];
  };
  const riskProblems = () =>
    [...document.querySelectorAll('[data-segments]')].flatMap((row) => {
      const { risk, segments } = row.dataset;
      const tokens = { low: '--osa-risk-low', medium: '--osa-risk-med', high: '--osa-risk-high' };
      const fill = resolveColor(tokens[risk]);
      const line = \`1px solid \${resolveColor('--osa-border-default')}\`;
      const parts = [...row.querySelectorAll('[data-segment]')];
      const filled = parts.filter((part) => part.dataset.segment === 'filled');
      const isOutlined = (part) => {
        const style = getComputedStyle(part);
        return ['top', 'right', 'bottom', 'left'].every((side) =>
          ['width', 'style', 'color'].map((name) => style.getPropertyValue(\`border-\${side}-\${name}\`)).join(' ') === line);
      };
      const label = row.querySelector('[data-risk-label]')?.innerText ?? '';
      return [
        parts.length === 8 && filled.length === Number(segments) ? '' : \`\${filled.length} of \${parts.length} filled\`,
        filled.every((part) => getComputedStyle(part).backgroundColor === fill) ? '' : 'wrong fill',
        parts.every((part) => filled.includes(part) || isOutlined(part)) ? '' : 'an empty segment has no outline',
        label.startsWith({ low: '✓ ', medium: '▲ ', high: '◆ ' }[risk]) ? '' : \`label "\${label}"\`,
      ].filter(Boolean).map((problem) => \`\${risk} bar: \${problem}\`);
    });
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
  const SIDES = ['top', 'right', 'bottom', 'left'];
  const isNear = (value, expected) => Math.abs(value - expected) < 0.51;
  const hasEdge = (element, width) => {
    const style = getComputedStyle(element);
    const line = \`\${width}px solid \${resolveColor('--osa-border-default')}\`;
    return SIDES.every((side) =>
      ['width', 'style', 'color'].map((name) => style.getPropertyValue(\`border-\${side}-\${name}\`)).join(' ') === line);
  };
  const corner = () => document.querySelector('button[data-action="toggle-chat"]');
  const chat = () => document.querySelector('[data-chat-panel]');
  const page = () => document.querySelector('[data-professor-page]');
  /**
   * MM-04: every pixel of the 64x64 sprite as one CSS pixel, with 8 pixels of bg-subtle on every side. In
   * the corner that ground is the button, and on his page the image itself.
   */
  const professorProblems = () => {
    const images = [...document.querySelectorAll('img[data-professor]')];
    if (images.length !== 1) return [\`\${images.length} portraits instead of one\`];
    const [image] = images;
    const drawn = getComputedStyle(image);
    const padding = (side) => parseFloat(drawn.getPropertyValue(\`padding-\${side}\`));
    const outer = image.getBoundingClientRect();
    const [x, y] = [outer.x + padding('left'), outer.y + padding('top')];
    const width = outer.width - padding('left') - padding('right');
    const height = outer.height - padding('top') - padding('bottom');
    const position = \`\${-${SPRITE_SIZE} * ${JSON.stringify(MOODS)}.indexOf(image.dataset.professor)}px 0px\`;
    const ground = page() === null ? image.parentElement : image;
    const box = ground.getBoundingClientRect();
    const frame = getComputedStyle(ground);
    return [
      page() === null
        ? ground === corner() ? '' : 'not directly in the corner button'
        : page().contains(image) ? '' : 'not on his page',
      image.complete && image.naturalWidth === ${MOODS.length * SPRITE_SIZE} && image.naturalHeight === ${SPRITE_SIZE}
        ? '' : \`a sheet of \${image.naturalWidth}x\${image.naturalHeight}\`,
      width === ${SPRITE_SIZE} && height === ${SPRITE_SIZE} ? '' : \`drawn at \${width}x\${height}\`,
      [x, y].every((edge) => Number.isInteger(edge * devicePixelRatio)) ? '' : \`between the pixels at \${x}, \${y}\`,
      drawn.objectFit === 'none' ? '' : \`object-fit \${drawn.objectFit}\`,
      drawn.objectPosition === position ? '' : \`object-position \${drawn.objectPosition}, not \${position}\`,
      drawn.imageRendering === (CSS.supports('image-rendering', 'pixelated') ? 'pixelated' : 'crisp-edges') ? '' : \`image-rendering \${drawn.imageRendering}\`,
      drawn.display === 'block' ? '' : \`display \${drawn.display}\`,
      box.width === 80 && box.height === 80 ? '' : \`a ground of \${box.width}x\${box.height}\`,
      SIDES.every((side) => frame.getPropertyValue(\`border-\${side}-width\`) === '0px') ? '' : 'a border',
      SIDES.every((side) => frame.getPropertyValue(\`padding-\${side}\`) === '8px') ? '' : 'padding not 8px',
      frame.backgroundColor === resolveColor('--osa-bg-subtle') ? '' : \`background \${frame.backgroundColor}\`,
    ].filter(Boolean).map((problem) => \`Master \${image.dataset.professor}: \${problem}\`);
  };
  /** No material of this run holds the old name, so it may be nowhere, not even in hidden text. */
  const nameProblems = () => {
    const names = ${JSON.stringify(NAMES)}[document.documentElement.lang];
    const labels = ['aria-label', 'title', 'alt', 'placeholder'].flatMap((name) =>
      [...document.querySelectorAll(\`[\${name}]\`)].map((element) => element.getAttribute(name)));
    const old = [document.title, document.body.textContent, ...labels]
      .flatMap((text) => text.match(/.{0,20}profess?or.{0,20}/gi) ?? [])
      .map((text) => \`the old name in "\${text}"\`);
    const image = document.querySelector('img[data-professor]');
    const mood = names.moods[image.dataset.professor];
    const [button, panel] = [corner(), chat()];
    const shown = [
      [image.alt, mood],
      ...(button === null ? [] : [
        [button.getAttribute('aria-label') ?? [...button.children].map((part) => part.alt ?? part.textContent).join(', '),
          \`\${names.open}, \${mood}\`],
      ]),
      ...(panel === null ? [] : [
        [document.getElementById(panel.getAttribute('aria-labelledby'))?.innerText, names.heading],
      ]),
      ...(page() === null ? [] : [[page().querySelector('h1')?.innerText, names.heading]]),
    ];
    return [...old, ...shown.filter(([text, name]) => text !== name).map(([text, name]) => \`"\${text}" instead of "\${name}"\`)];
  };
  const isInside = (inner, outer) =>
    inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 &&
    inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
  const areOverlapping = (a, b) =>
    a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const isOnTop = (element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  };
  const viewport = () => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });
  const cornerProblems = () => {
    const button = corner();
    if (page() !== null) return [button, chat()].filter(Boolean).map((over) => \`\${describe(over)} on the page of the Master\`);
    if (button === null || !isVisible(button)) return ['no button in the corner'];
    const box = button.getBoundingClientRect();
    return [
      isInside(box, viewport()) && isOnTop(button) ? '' : 'the Master is out of view or covered',
      isNear(innerHeight - box.bottom, 0) && isNear(innerWidth - box.right, 22)
        ? '' : \`the Master is \${innerHeight - box.bottom}px from the bottom and \${innerWidth - box.right}px from the right\`,
    ].filter(Boolean);
  };
  const scrollers = (panel) =>
    [panel, ...panel.querySelectorAll('*')].filter((element) =>
      element.localName !== 'textarea' && element.scrollHeight > element.clientHeight + 1 &&
      ['auto', 'scroll'].includes(getComputedStyle(element).overflowY));
  /** Ends with the newest message in view. */
  const lostWhileScrolling = (root, elements, box) =>
    ['start', 'end'].flatMap((place) => {
      for (const element of scrollers(root)) {
        element.scrollTo({ top: place === 'end' ? element.scrollHeight : 0, behavior: 'instant' });
      }
      return elements
        .filter((element) => !isInside(element.getBoundingClientRect(), box))
        .map((element) => \`\${element.dataset.action ?? element.localName} is out of view at the \${place} of the thread\`);
    });
  const composerOf = (root) =>
    ['tutor-question', 'send-question']
      .map((action) => root.querySelector(\`[data-action="\${action}"]\`))
      .filter((element) => element !== null);
  const chatProblems = () => {
    const panel = chat();
    if (panel === null) return [];
    const box = panel.getBoundingClientRect();
    return [
      ...lostWhileScrolling(panel, composerOf(panel), box),
      isInside(box, viewport()) ? '' : 'the chat is partly out of the window',
      isNear(innerHeight - box.bottom, 88) ? '' : \`the chat ends \${innerHeight - box.bottom}px above the bottom\`,
      box.width <= Math.min(380, innerWidth - 32) + 0.5 && box.height <= innerHeight - 112 + 0.5
        ? '' : \`the chat is \${box.width}x\${box.height}\`,
      areOverlapping(box, corner().getBoundingClientRect()) ? 'the chat covers the Master' : '',
    ].filter(Boolean);
  };
  /** The form of the provider is longer than a small window, so there the page itself may scroll. */
  const pageProblems = () => {
    const root = page();
    if (root === null || document.querySelector('[data-tutor-view]').dataset.tutorView !== 'chat') return [];
    const fixed = [...composerOf(root), ...document.querySelectorAll('main :is(h1, img[data-professor], [data-action="back"], [data-action="close-panel"])')];
    return [
      ...lostWhileScrolling(root, fixed, viewport()),
      ...[document.querySelector('main'), document.documentElement]
        .filter((element) => element.scrollHeight > element.clientHeight + 1)
        .map((element) => \`\${element.localName} scrolls by \${element.scrollHeight - element.clientHeight}px\`),
    ];
  };
  const panelProblems = () => {
    const panel = chat();
    if (panel === null) return [];
    const { backgroundColor } = getComputedStyle(panel);
    const isDark = document.documentElement.dataset.theme === 'dark';
    return [
      hasEdge(panel, 1) ? '' : 'the edge is not 1px in border-default',
      !isDark || backgroundColor === resolveColor('--osa-bg-subtle') ? '' : \`background \${backgroundColor}\`,
    ].filter(Boolean);
  };
  const detailsProblems = () => {
    if (document.querySelector('main').dataset.screen !== 'map') return [];
    const details = document.querySelector('.details');
    if (details === null || !isVisible(details)) return ['the map shows no details'];
    const box = details.getBoundingClientRect();
    return [
      ...[corner(), chat()].filter((over) => over !== null && areOverlapping(box, over.getBoundingClientRect()))
        .map((over) => \`the details lie under \${over === chat() ? 'the chat' : 'the Master'}\`),
      isInside(box, viewport()) ? '' : 'the details are partly out of the window',
      box.width >= 240 ? '' : \`the details are \${box.width}px wide\`,
      ...[...details.querySelectorAll('button')].filter((button) => {
        const { left, right } = button.getBoundingClientRect();
        return left < box.left || right > box.right;
      }).map((button) => \`\${describe(button)} sticks out of the details\`),
    ].filter(Boolean);
  };
  const hasOwnText = (element) =>
    [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim() !== '');
  const opacityOf = (element) =>
    element === null ? 1 : Number(getComputedStyle(element).opacity) * opacityOf(element.parentElement);
  const textsIn = (root) =>
    [...root.querySelectorAll('*')].filter((element) => {
      const { width, height } = element.getBoundingClientRect();
      return hasOwnText(element) && isVisible(element) && width > 1 && height > 1;
    });
  const fadedTexts = () =>
    textsIn(document.body)
      .filter((element) => element.closest(':disabled, [aria-disabled="true"]') === null && opacityOf(element) < 0.999)
      .map((element) => \`opacity \${opacityOf(element)} on \${describe(element)}\`);
  const formProblems = () => {
    const form = document.querySelector('[data-panel="entry"]');
    if (form === null) return [];
    return [...form.querySelectorAll('input, select, button, [data-duplicate]')]
      .filter((part) => !isInside(part.getBoundingClientRect(), viewport()) || !isOnTop(part))
      .map((part) => \`\${part.dataset.action ?? 'the warning'} is out of view or covered\`);
  };
  /** A form or a preview may be longer than the window, and then the page scrolls. */
  const calendarProblems = () => {
    const main = document.querySelector('main');
    if (main.dataset.screen !== 'calendar' || innerWidth < 1280) return [];
    if (document.querySelector('[data-panel]') !== null) return [];
    return [main, document.documentElement]
      .filter((element) => element.scrollHeight > element.clientHeight + 1)
      .map((element) => \`\${element.localName} is \${element.scrollHeight - element.clientHeight}px too high\`);
  };
  /** What is under the Master at the end of the page stays there, because nothing scrolls higher. */
  const coveredProblems = () => {
    const main = document.querySelector('main');
    if (!${JSON.stringify(SCROLLED_SCREENS)}.includes(main.dataset.screen)) return [];
    const top = main.scrollTop;
    main.scrollTo({ top: main.scrollHeight, behavior: 'instant' });
    const box = corner().getBoundingClientRect();
    const covered = [...new Set([...controls(), ...textsIn(main)])]
      .filter((element) => main.contains(element) && areOverlapping(element.getBoundingClientRect(), box))
      .map((element) => \`\${describe(element)} ends up under the Master\`);
    main.scrollTo({ top, behavior: 'instant' });
    return covered;
  };
  /** A sticky card moves over the page as it scrolls, so one position proves nothing. */
  const stackedProblems = () => {
    const main = document.querySelector('main');
    const cards = [...main.querySelectorAll('.organizer-card, .intake-card')].filter(isVisible);
    const top = main.scrollTop;
    const stacked = [0, 0.5, 1].flatMap((place) => {
      main.scrollTo({ top: place * (main.scrollHeight - main.clientHeight), behavior: 'instant' });
      return cards.flatMap((card, index) =>
        cards.slice(index + 1)
          .filter((other) => !card.contains(other) && !other.contains(card) &&
            areOverlapping(card.getBoundingClientRect(), other.getBoundingClientRect()))
          .map((other) => \`\${describe(card)} and \${describe(other)} overlap with the page scrolled by \${main.scrollTop}px\`));
    });
    main.scrollTo({ top, behavior: 'instant' });
    return stacked;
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
  /** Faint, or on the topics gray at full strength, which a student can still read. */
  const looksOff = (button) => {
    const { opacity, color, backgroundColor, borderTopColor } = getComputedStyle(button);
    const isGray = color === resolveColor('--osa-text-secondary') &&
      backgroundColor === resolveColor('--osa-bg-subtle') && borderTopColor === 'rgba(0, 0, 0, 0)';
    return opacity === '0.48' || (opacity === '1' && isGray);
  };
  window.__audit = {
    findProblems: () => ({
      overflow: [document.documentElement, ...document.body.querySelectorAll('*')]
        .filter((element) => isVisible(element) && !isOnCanvas(element) && overflows(element))
        .map(describe),
      small: controls().filter(isTooSmall).map(describe),
      faint: controls().filter(hasFaintBorder).map(describe),
      map: [
        ...points().flatMap((point, index) =>
          points().slice(index + 1).filter((other) => areTooClose(point, other))
            .map((other) => \`\${describe(point)} is too close to \${describe(other)}\`)),
        ...points().filter(isCut).map((point) => \`text cut in \${describe(point)}\`),
        ...[...document.querySelectorAll('[data-canvas] polyline')].filter(hasWrongEdge)
          .map(() => 'a line is not 2px in border-default'),
      ],
      ratings: ratingProblems(),
      risks: riskProblems(),
      dimmed: [...document.querySelectorAll('button[aria-disabled="true"], button:disabled')]
        .filter((button) => !looksOff(button))
        .map(describe),
      professor: professorProblems(),
      names: nameProblems(),
      panel: panelProblems(),
      details: detailsProblems(),
      faded: fadedTexts(),
      calendar: calendarProblems(),
      form: formProblems(),
      page: pageProblems(),
      covered: coveredProblems(),
      stacked: stackedProblems(),
      corner: [...cornerProblems(), ...chatProblems()],
    }),
    detailsProblems,
    chatProblems,
    hasOverflow: () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    isShown: (selector) => [...document.querySelectorAll(selector)].some(isVisible),
    scrolledThread: () => {
      const root = chat() ?? page();
      return root !== null && scrollers(root).length > 0;
    },
    /** What of these the chat covers. */
    underChat: (selectors) => {
      const box = chat().getBoundingClientRect();
      return selectors.filter((selector) =>
        [...document.querySelectorAll(selector)].some((element) => areOverlapping(box, element.getBoundingClientRect())));
    },
    /** MM-05: each of these is on the screen and at least 44x44. */
    targetProblems: (selectors) =>
      selectors.flatMap((selector) => {
        const targets = [...document.querySelectorAll(selector)].map(toTarget).filter(isVisible);
        return targets.length === 0 ? [\`\${selector} is missing\`] : targets.filter(isTooSmall).map(describe);
      }),
    /** MM-01: rings that are there although nothing has the focus. */
    restingRings: () => {
      const ring = resolveColor('--osa-focus-ring');
      return [...document.body.querySelectorAll('*')].filter((element) => {
        const style = getComputedStyle(element);
        return isVisible(element) && (style.outlineStyle !== 'none' || style.boxShadow.includes(ring) ||
          SIDES.some((side) => style.getPropertyValue(\`border-\${side}-style\`) !== 'none' &&
            style.getPropertyValue(\`border-\${side}-color\`) === ring));
      }).map(describe);
    },
    /** Text that is done or a source: quiet by its color alone. */
    quietTextProblems: (selector) => {
      const rows = [...document.querySelectorAll(selector)];
      if (rows.length === 0) return [\`no \${selector}\`];
      const secondary = resolveColor('--osa-text-secondary');
      return rows.flatMap((row) => [...(hasOwnText(row) ? [row] : []), ...textsIn(row)])
        .filter((element) => element.closest('[data-action="remove-entry"]') === null)
        .filter((element) => opacityOf(element) !== 1 || getComputedStyle(element).color !== secondary)
        .map((element) => \`opacity \${opacityOf(element)} and \${getComputedStyle(element).color} on \${describe(element)}\`);
    },
    /** For the edges of the chat, which are thinner than a target has to be. */
    hasRing: () => hasFocusRing(document.activeElement),
    focusedControl: () => tabStops().indexOf(toTarget(document.activeElement)),
    controlCount: () => tabStops().length,
    describeControl: (index) => describe(tabStops()[index]),
    focusHasRing: () =>
      [document.activeElement, toTarget(document.activeElement)].some(
        (element) => isVisible(element) && !isTooSmall(element) && hasFocusRing(element),
      ),
    outlined: () =>
      [...document.querySelectorAll('*')]
        .filter((element) => isVisible(element) && getComputedStyle(element).outlineStyle !== 'none')
        .map(describe),
  };
})()`;

const PROBLEM_KINDS = [
  'overflow',
  'small',
  'faint',
  'map',
  'ratings',
  'risks',
  'dimmed',
  'faded',
  'professor',
  'names',
  'corner',
  'panel',
  'details',
  'calendar',
  'form',
  'page',
  'covered',
  'stacked',
] as const;
type PageProblems = Record<(typeof PROBLEM_KINDS)[number], string[]>;

async function openFreshExercise(app: App): Promise<void> {
  await openFirstExercise(app);
  await app.waitForValue(VERDICT, null);
}

interface View {
  readonly name: string;
  readonly open: (app: App, file: ExportFile) => Promise<void>;
}

async function typeLine(app: App, lines: Record<Locale, string>): Promise<void> {
  await openAssessments(app);
  const locale = await app.evaluate<Locale>('document.documentElement.lang');
  await typeInto(app, 'quick-add', lines[locale]);
}

const EMPTY_VIEWS: readonly View[] = [
  { name: 'assessments-empty', open: openAssessments },
  { name: 'calendar-empty', open: openCalendar },
  { name: 'tutor-off', open: (app) => openTutor(app, TUTOR_SUBJECT) },
  { name: 'professor-empty', open: (app) => openProfessor(app, TUTOR_SUBJECT) },
];

/** A saved deadline with a name of its own, for the views that show a duplicate. */
function deadlineToRepeat(): EntryRow {
  const entry = savedEntries().find((saved) => isOpen(saved) && saved.note !== '');
  if (entry === undefined) throw new Error('No open deadline with a name is saved');
  return entry;
}

function deadlinesToShow(): string {
  const { subject_id, kind, note, due_date } = deadlineToRepeat();
  const subject = STARTER_SUBJECTS.find(({ id }) => id === subject_id)?.title.pl;
  const [d15, d20] = [nextMonthDay(15), nextMonthDay(20)].map(isoDay);
  return [
    'Terminy, semestr zimowy',
    [due_date, subject ?? [], kind, note].flat().join(' | '),
    `${d15} | Statystyka | kolokwium | testy istotności`,
    `${d20} | Historia sztuki | prezentacja | barok we Włoszech`,
    `${d15} - statystyka - kolokwium - Testy istotnosci`,
    'Poprawka w drugi wtorek po sesji',
  ].join('\n');
}

const DUPLICATE_ROWS =
  'document.querySelectorAll(\'[data-import-row][data-checked="false"] [data-duplicate]\').length';

async function openEntryForm(app: App, day = isoDay(new Date())): Promise<void> {
  await openCalendar(app);
  while (!(await app.evaluate<boolean>(`document.querySelector('${dayCell(day)}') !== null`))) {
    await app.click('[data-action="calendar-next"]');
    await settle(app);
  }
  await app.click(dayCell(day));
  await app.waitForValue(CALENDAR_PANEL, 'entry');
}

const VIEWS: readonly View[] = [
  { name: 'assessments', open: openAssessments },
  { name: 'calendar', open: openCalendar },
  { name: 'calendar-form', open: (app) => openEntryForm(app) },
  {
    name: 'calendar-form-duplicate',
    open: async (app) => {
      const { subject_id, kind, note, due_date } = deadlineToRepeat();
      await openEntryForm(app, due_date);
      await fillEntry(app, { title: note.toUpperCase(), subject: subject_id ?? '', kind });
      await app.click('[data-action="save-assessment"]');
      await app.waitForValue(PANEL_STEP, 'confirming');
    },
  },
  {
    name: 'calendar-import',
    open: async (app) => {
      await openCalendar(app);
      await chooseDeadlines(app, writeDeadlines('terminy-semestr-zimowy.txt', deadlinesToShow()));
      await app.waitForValue(CALENDAR_PANEL, 'import');
      await app.waitForValue(DUPLICATE_ROWS, 2);
      await scrollTo(app, '[data-import-row]:has([data-duplicate])', 'end');
    },
  },
  // The map after these two clears the filter.
  {
    name: 'sidebar-search',
    open: async (app) => {
      await openAssessments(app);
      await typeInto(app, 'filter-subjects', 'stat');
      await app.waitForValue(SUBJECT_IDS, ['statistics']);
    },
  },
  {
    name: 'sidebar-search-empty',
    open: async (app) => {
      await typeInto(app, 'filter-subjects', 'xyz');
      await app.waitForValue(`${FILTER_HINT} !== ''`, true);
    },
  },
  { name: 'map', open: (app) => openMap(app) },
  {
    name: 'map-outline',
    open: async (app) => {
      await openMap(app);
      await setOutline(app, true);
    },
  },
  {
    name: 'map-full',
    open: async (app) => {
      await openMap(app);
      await setFullScreen(app, true);
    },
  },
  {
    name: 'map-full-outline',
    open: async (app) => {
      await openMap(app);
      await setFullScreen(app, true);
      await setOutline(app, true);
    },
  },
  {
    name: 'map-branch',
    open: async (app) => {
      await openMap(app);
      await selectBranch(app);
      await app.click('[data-action="focus"]');
      await app.waitForValue(MAP_READY, 'ready');
    },
  },
  {
    name: 'search',
    open: async (app) => {
      await openMap(app);
      await setOutline(app, true);
      await search(app, 'p');
      await app.waitForValue("document.querySelector('[data-hit-node]') !== null", true);
    },
  },
  {
    name: 'cover',
    open: async (app) => {
      await openCover(app);
      await setOutline(app, true);
    },
  },
  {
    name: 'cover-rating',
    open: async (app) => {
      await openCover(app);
      await app.click('[data-action="reveal"]');
      await app.waitForValue(RATINGS_SHOWN, true);
    },
  },
  { name: 'study', open: openTopic },
  {
    name: 'review',
    open: async (app) => {
      await openSubject(app);
      await goTo(app, 'review');
      await app.click('[data-action="reveal"]');
      await app.waitForValue(RATINGS_SHOWN, true);
    },
  },
  { name: 'exercise', open: openFreshExercise },
  {
    name: 'exercise-hint',
    open: async (app) => {
      await openFreshExercise(app);
      await app.click('[data-action="show-hint"]');
      await app.waitForValue(HINT_COUNT, '1');
    },
  },
  {
    name: 'exercise-wrong',
    open: async (app) => {
      await openFreshExercise(app);
      await sendAnswer(app, '1', 'wrong-value');
    },
  },
  {
    name: 'exercise-solution',
    open: async (app) => {
      await openFreshExercise(app);
      await sendAnswer(app, '1', 'wrong-value');
      await app.click('[data-action="show-solution"]');
      await app.waitForValue("document.querySelector('[data-solution]') !== null", true);
    },
  },
  {
    name: 'exercise-correct',
    open: async (app) => {
      await openFreshExercise(app);
      await sendAnswer(app, (await equilibriumPrice(app)).toFixed(2), 'correct');
    },
  },
  {
    name: 'assessments-preview',
    open: async (app) => {
      await typeLine(app, { pl: 'mikro kolokwium pt 10:00', en: 'stats exam Fri 14:30' });
      await app.waitForValue(`${PREVIEW} !== null`, true);
      await scrollTo(app, '[data-quick-add]', 'end');
    },
  },
  {
    name: 'assessments-error',
    open: async (app) => {
      await typeLine(app, { pl: 'mikro kolokwium 31.02 10:00', en: 'stats exam 31 Feb 14:30' });
      await app.click('[data-action="add-entry"]');
      await app.waitForValue(QUICK_ADD, 'rejected');
      await scrollTo(app, '[data-quick-add]', 'end');
    },
  },
  {
    name: 'assessments-risk',
    open: async (app) => {
      await goTo(app, 'assessments');
      await app.evaluate(`[...document.querySelectorAll('[data-segments]')].at(-1)
        .scrollIntoView({ block: 'center' })`);
    },
  },
  {
    name: 'calendar-week',
    open: async (app) => {
      await openCalendar(app);
      await app.click('[data-calendar-view="week"]');
      await app.waitForValue("document.querySelectorAll('[data-day]').length", 7);
      const friday = `document.querySelector('[data-day="${isoDay(nextFriday('14:30'))}"]') !== null`;
      if (!(await app.evaluate<boolean>(friday))) await app.click('[data-action="calendar-next"]');
      await app.waitForValue(friday, true);
      await app.evaluate(
        `document.querySelector('[data-agenda]').scrollIntoView({ block: 'nearest' })`,
      );
    },
  },
  {
    name: 'glossary',
    open: async (app) => {
      await openSubject(app);
      await goTo(app, 'glossary');
    },
  },
  {
    name: 'data',
    open: async (app) => {
      await goTo(app, GROUND);
      await goTo(app, 'data');
    },
  },
  {
    name: 'data-import',
    open: async (app, file) => {
      await goTo(app, 'data');
      await chooseFile(app, 'mindmap-backup.json', JSON.stringify(file));
      await app.waitForValue(IMPORT_STATE, 'ready');
    },
  },
  {
    name: 'map-outline-chat',
    open: async (app) => {
      await openMap(app);
      await setOutline(app, true);
      await setChat(app, true);
    },
  },
  {
    name: 'map-branch-chat',
    open: async (app) => {
      await openMap(app);
      await selectBranch(app);
      await setChat(app, true);
    },
  },
  {
    name: 'assessments-chat',
    open: async (app) => {
      await openAssessments(app);
      await setChat(app, true);
    },
  },
];

async function checkLayouts(app: App, file: ExportFile, shown = VIEWS, of = ''): Promise<void> {
  const problems: PageProblems = {
    overflow: [],
    small: [],
    faint: [],
    map: [],
    ratings: [],
    risks: [],
    dimmed: [],
    faded: [],
    professor: [],
    names: [],
    corner: [],
    panel: [],
    details: [],
    calendar: [],
    form: [],
    page: [],
    covered: [],
    stacked: [],
  };
  const ring: string[] = [];
  const wrongSizes: string[] = [];
  let screenshots = 0;
  let focusStops = 0;
  let chats = 0;
  let scrolledThreads = 0;
  const seen = { map: 0, calendar: 0, professor: 0, form: 0, scrolled: 0 };
  await app.evaluate(INSTALL_AUDIT);

  for (const layout of LAYOUTS) {
    const { width, height, theme, locale } = layout;
    await applyLayout(app, layout);
    for (const { name: view, open } of shown) {
      await open(app, file);
      await settle(app);
      const name = `${view}-${width}x${height}-${theme}-${locale}`;
      const found = await app.evaluate<PageProblems>('window.__audit.findProblems()');
      for (const kind of PROBLEM_KINDS) {
        problems[kind].push(...found[kind].map((problem) => `${name}: ${problem}`));
      }
      const screen = await app.evaluate<Screen>(SCREEN);
      const panel = await app.evaluate<string | null>(CALENDAR_PANEL);
      if (screen === 'map' || screen === 'professor') seen[screen] += 1;
      if (SCROLLED_SCREENS.includes(screen)) seen.scrolled += 1;
      if (screen === 'calendar' && panel === null) seen.calendar += 1;
      if (screen === 'calendar' && panel === 'entry') seen.form += 1;
      if (await app.evaluate<boolean>(HAS_CHAT)) chats += 1;
      if (await app.evaluate<boolean>('window.__audit.scrolledThread()')) scrolledThreads += 1;
      if (width === MIN_WIDTH) continue;

      const size = await saveScreenshot(app, name, layout);
      screenshots += 1;
      if (size !== `${width}x${height}`) wrongSizes.push(`${name}: ${size}`);
      if (width === 1280 && locale === 'pl') {
        const focus = await tabThrough(app);
        focusStops += focus.stops;
        ring.push(...focus.problems.map((problem) => `${name}: ${problem}`));
      }
    }
  }

  const views = `${LAYOUTS.length * shown.length} views from ${MIN_WIDTH}x640 to 1440x900`;
  checkAll(`nothing overflows sideways${of}`, views, problems.overflow);
  checkAll(`every control is at least 44x44${of}`, views, problems.small);
  checkAll(`no control is outlined in border-subtle${of}`, views, problems.faint);
  checkAll(`points on the map keep 8px apart and show their whole text${of}`, views, problems.map);
  checkAll(`rating buttons are 56px high and 8px apart${of}`, views, problems.ratings);
  checkAll(`risk bars show 8 countable segments, a glyph and words${of}`, views, problems.risks);
  checkAll(`controls that cannot be used are dimmed${of}`, views, problems.dimmed);
  checkAll(`no other text is faded${of}`, views, problems.faded);
  checkAll(
    `MM-04: one Master is drawn 64x64, in the corner and on his page on a borderless 80x80 ground of bg-subtle${of}`,
    views,
    problems.professor,
  );
  checkAll(
    `the Master is called Mistrz or Master AI in every text and label, and by his old name nowhere${of}`,
    views,
    problems.names,
  );
  checkAll(
    `the Master and the question field stay in view${of}`,
    `${views}, ${chats} with the chat open and ${seen.professor} on its page, ${scrolledThreads} of them with a thread that scrolls`,
    problems.corner,
  );
  if (seen.professor > 0) {
    checkAll(
      `on the page of the Master only the conversation scrolls, under his portrait and over the question field${of}`,
      `${seen.professor} views`,
      problems.page,
    );
  }
  if (chats > 0) {
    checkAll(
      `critique 2: the chat has an edge in border-default and a background of its own in dark${of}`,
      `${chats} views`,
      problems.panel,
    );
  }
  if (seen.map > 0) {
    checkAll(
      `the details of the map stay clear of the Master and the chat${of}`,
      `${seen.map} views`,
      problems.details,
    );
  }
  if (seen.calendar > 0) {
    checkAll(
      `the calendar fits the window from 1280x800 on${of}`,
      `${seen.calendar} views, those at the minimum size may scroll`,
      problems.calendar,
    );
  }
  if (seen.form > 0) {
    checkAll(
      `an open form is in view with its warning and its buttons, clear of the Master${of}`,
      `${seen.form} views`,
      problems.form,
    );
  }
  if (seen.scrolled > 0) {
    checkAll(
      `everything on the assessments, on the topics and in an open-ended test scrolls clear of the Master${of}`,
      `${seen.scrolled} views`,
      problems.covered,
    );
  }
  checkAll(`no card covers another while the page scrolls${of}`, views, problems.stacked);
  checkAll(
    `Tab reaches every control and shows the focus ring${of}`,
    `${focusStops} stops in both themes`,
    ring,
  );
  checkAll(`screenshots have 1 pixel per CSS pixel${of}`, `${screenshots} files`, wrongSizes);
}

/** Runs after the layouts, because the pointer stays where it clicked and would show hover colors. */
async function checkMouse(app: App): Promise<void> {
  const problems: string[] = [];
  for (const layout of LAYOUTS.filter(({ width }) => width === 1280)) {
    await applyLayout(app, layout);
    problems.push(...(await clickWithMouse(app, layout)));
  }
  checkAll('a mouse click shows no focus ring', 'both themes', problems);
}

/** Also closes what lies over the screens: the chat and the full-screen map. */
async function applyLayout(app: App, { width, height, theme, locale }: Layout): Promise<void> {
  await setChat(app, false);
  await setFullScreen(app, false);
  await app.send({ command: 'resize', width, height });
  await app.waitForValue('[innerWidth, innerHeight]', [width, height]);
  await choose(app, 'theme', theme);
  await choose(app, 'locale', locale);
}

/** Waits for `script`. A key press brings the window to the front, and F19 does nothing in the app. */
async function waitInFront(app: App, isInFront: string, script: string): Promise<void> {
  await waitFor(
    `${script} to be true`,
    async () => {
      if (!(await app.evaluate<boolean>(isInFront))) {
        await app.send({ command: 'key', text: '\uf716', code: 80 });
      }
      return app.evaluate<boolean>(script);
    },
    Boolean,
  );
}

/** Waits until fonts and images are in and no transition runs, so measurements and images are final. */
async function settle(app: App): Promise<void> {
  const isSettled = `document.fonts.status === 'loaded' &&
    [...document.images].every((image) => image.complete) &&
    document.getAnimations().every((animation) => animation.playState !== 'running')`;
  try {
    // WebKit holds transitions back in a covered window, and another app can cover it at any time.
    await waitInFront(app, '!document.hidden', isSettled);
  } catch (error) {
    const state = await app.evaluate<object>(`({
      visibility: document.visibilityState,
      hasFocus: document.hasFocus(),
      fonts: document.fonts.status,
      images: [...document.images].filter((image) => !image.complete).length,
      animations: document.getAnimations().map(({ playState, currentTime, effect }) =>
        [playState, currentTime, effect.target.localName + '.' + effect.target.className]),
    })`);
    throw new Error(`The page does not settle: ${JSON.stringify(state)}`, { cause: error });
  }
}

/** Returns the size of the saved image in pixels. */
async function saveScreenshot(app: App, name: string, { width, height }: Layout): Promise<string> {
  const path = join(ARTIFACTS, `${name}.png`);
  // A scripted click leaves a focus ring that a mouse user would not see.
  await app.evaluate('document.activeElement.blur()');
  const sprite = await app.evaluate<ShownSprite>(SHOWN_SPRITE);
  await app.send({ command: 'snapshot', path });
  const snapshot = readBitmap(path);
  compareSprite(name, snapshot, snapshot.width / width, sprite);
  // A Retina display gives two pixels per CSS pixel.
  if (snapshot.width === 2 * width && snapshot.height === 2 * height) halveImage(path, snapshot);
  const header = readFileSync(path).subarray(16, 24);
  return `${header.readUInt32BE(0)}x${header.readUInt32BE(4)}`;
}

interface Bitmap {
  readonly data: Buffer;
  /** Where the pixels start. */
  readonly start: number;
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly stride: number;
  readonly isTopDown: boolean;
}

/** `sips` keeps the color and the alpha of every pixel of a PNG when it writes a BMP. */
function readBitmap(png: string): Bitmap {
  const path = join(tmpdir(), `mindmap-pixels-${process.pid}.bmp`);
  spawnSync('/usr/bin/sips', ['--setProperty', 'format', 'bmp', png, '--out', path]);
  const data = readFileSync(path);
  rmSync(path);
  const width = data.readInt32LE(18);
  const height = data.readInt32LE(22);
  const channels = data.readUInt16LE(28) / 8;
  return {
    data,
    start: data.readUInt32LE(10),
    width,
    height: Math.abs(height),
    channels,
    stride: Math.ceil((width * channels) / 4) * 4,
    isTopDown: height < 0,
  };
}

function colorAt(bitmap: Bitmap, x: number, y: number): number {
  const { data, start, height, channels, stride, isTopDown } = bitmap;
  const row = isTopDown ? y : height - 1 - y;
  return data.readUIntLE(start + row * stride + x * channels, channels);
}

interface ShownSprite {
  readonly mood: (typeof MOODS)[number];
  readonly theme: string;
  readonly place: 'page' | 'corner';
  readonly x: number;
  readonly y: number;
}

const SHOWN_SPRITE = `(() => {
  const image = document.querySelector('img[data-professor]');
  const { x, y } = image.getBoundingClientRect();
  const { paddingLeft, paddingTop } = getComputedStyle(image);
  return {
    mood: image.dataset.professor,
    theme: document.documentElement.dataset.theme,
    place: image.closest('[data-professor-page]') === null ? 'corner' : 'page',
    x: x + parseFloat(paddingLeft),
    y: y + parseFloat(paddingTop),
  };
})()`;

const SHEET = readBitmap(join(PROJECT, 'src/app/mistrz/mistrz-spritesheet.png'));
/** What `colorAt` gives for a pixel without color and alpha. */
const CLEAR = 0;
/** How much of the ground around a sprite is compared too. Further out its corners are round. */
const GROUND_EDGE = 2;
const sprites = { compared: 0, seen: new Set<string>(), problems: [] as string[] };

/**
 * Compares a photographed Master with the sprite of his mood in the sheet. A snapshot is in the color
 * profile of the display, so its colors are not those of the sheet. But each pixel of the sprite has to
 * be one square of one color, and each color of the sheet one color of its own in the snapshot. The
 * clear pixels count as a color, which is that of the ground.
 */
function compareSprite(
  name: string,
  snapshot: Bitmap,
  scale: number,
  { mood, theme, place, x, y }: ShownSprite,
): void {
  sprites.compared += 1;
  for (const what of [mood, place]) sprites.seen.add(`${what} in ${theme}`);
  if (scale !== 1 && scale !== 2) {
    sprites.problems.push(`${name}, ${mood}: ${scale} pixels of the snapshot for one of the page`);
    return;
  }
  const shown = new Map<number, number>();
  let mixed = 0;
  let wrong = 0;
  for (let row = -GROUND_EDGE; row < SPRITE_SIZE + GROUND_EDGE; row += 1) {
    for (let column = -GROUND_EDGE; column < SPRITE_SIZE + GROUND_EDGE; column += 1) {
      const isGround = Math.min(row, column) < 0 || Math.max(row, column) >= SPRITE_SIZE;
      const source = isGround
        ? CLEAR
        : colorAt(SHEET, MOODS.indexOf(mood) * SPRITE_SIZE + column, row);
      const square = new Set<number>();
      for (let part = 0; part < scale * scale; part += 1) {
        const left = Math.round((x + column) * scale) + (part % scale);
        const top = Math.round((y + row) * scale) + Math.floor(part / scale);
        square.add(colorAt(snapshot, left, top));
      }
      const [color = CLEAR] = square;
      if (square.size !== 1) mixed += 1;
      else if ((shown.get(source) ?? color) !== color) wrong += 1;
      else shown.set(source, color);
    }
  }
  const merged = shown.size - new Set(shown.values()).size;
  if (mixed + wrong + merged > 0) {
    sprites.problems.push(
      `${name}, ${mood}: ${mixed} pixels of more than one color, ${wrong} of another color than the sheet has there, ${merged} colors that look like another`,
    );
  }
}

function checkSprites(): void {
  const missing = THEMES.flatMap((theme) =>
    [...MOODS, 'page', 'corner'].map((what) => `${what} in ${theme}`),
  ).filter((what) => !sprites.seen.has(what));
  checkAll(
    'zero mixels: the Master in every photograph is the sprite of his mood, pixel for pixel',
    `${sprites.compared} sprites at the resolution of the display, every mood in both themes, in the corner and on his page`,
    [...sprites.problems, ...missing.map((what) => `never photographed: ${what}`)],
  );
}

/**
 * Averages every 2x2 block of a PNG into one pixel. `sips --resampleHeightWidth` would sharpen across
 * the blocks and draw halos around the Master's pixels.
 */
function halveImage(path: string, bitmap: Bitmap): void {
  const { data: source, start, width, height, channels, stride } = bitmap;
  const file = `${path}.bmp`;
  const halfStride = Math.ceil(((width / 2) * channels) / 4) * 4;
  const rows = height / 2;
  const half = Buffer.alloc(start + halfStride * rows);
  source.copy(half, 0, 0, start);
  half.writeUInt32LE(half.length, 2);
  half.writeInt32LE(width / 2, 18);
  half.writeInt32LE(source.readInt32LE(22) / 2, 22);
  half.writeUInt32LE(halfStride * rows, 34);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < (width / 2) * channels; x += 1) {
      const left = start + 2 * y * stride + 2 * x - (x % channels);
      const right = left + channels;
      const sum =
        source.readUInt8(left) +
        source.readUInt8(right) +
        source.readUInt8(left + stride) +
        source.readUInt8(right + stride);
      half.writeUInt8(Math.round(sum / 4), start + y * halfStride + x);
    }
  }
  writeFileSync(file, half);
  spawnSync('/usr/bin/sips', ['--setProperty', 'format', 'png', file, '--out', path]);
  rmSync(file);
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
    // A window that has lost the focus to another app shows no ring at all.
    await waitInFront(app, 'document.hasFocus()', 'document.hasFocus()');
    if (!(await app.evaluate<boolean>('window.__audit.focusHasRing()'))) {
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

async function clickAt(app: App, selector: string): Promise<void> {
  const center = await app.evaluate<object>(`(() => {
    const { x, y, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  await app.send({ command: 'click', ...center });
}

/** Studies with the real mouse. The app moves focus to what each click opened, which must not show. */
async function clickWithMouse(app: App, { theme, locale }: Layout): Promise<string[]> {
  const problems: string[] = [];
  await openMap(app);
  await goTo(app, GROUND);
  // The click has to switch the ring off again after the keyboard switched it on.
  await app.send(KEYS.tab);
  for (const { selector, opens } of [
    { selector: 'button[data-subject-id]', opens: '[data-layout="ready"]' },
    { selector: '[data-action="cover"]', opens: '[data-action="reveal"]' },
    { selector: '[data-action="reveal"]', opens: 'button[data-rating]' },
  ]) {
    await clickAt(app, selector);
    await app.waitForValue(`document.querySelector(${JSON.stringify(opens)}) !== null`, true);
    await settle(app);
    const outlined = await app.evaluate<string[]>('window.__audit.outlined()');
    problems.push(...outlined.map((element) => `${theme}, ${locale}: outline on ${element}`));
  }
  return problems;
}

/** Presses real keys, so that the app menu or WebKit swallowing a shortcut would show. */
async function checkShortcuts(app: App): Promise<void> {
  await checkDigits(app);

  const countReviews = () => Number(query(REVIEW_COUNT)[0]?.total);
  const before = countReviews();
  await openMap(app);
  const ids = (await readNodes(app)).map(({ id }) => id);
  await setOutline(app, true);
  await app.send(KEYS.down);
  await app.waitForValue(SELECTED, ids[1]);
  await app.send(KEYS.down);
  await app.waitForValue(SELECTED, ids[2]);
  await app.waitForValue(
    `document.querySelector('[role="treeitem"][aria-selected="true"]').dataset.nodeId`,
    ids[2],
  );
  await app.send(KEYS.up);
  await app.waitForValue(SELECTED, ids[1]);
  check('the arrow keys move through outline and map together', true, ids.slice(0, 3).join(', '));

  const pointCount = "document.querySelectorAll('[data-map-node]').length";
  await app.send(KEYS.f);
  await app.waitForValue(`${pointCount} > 0 && ${pointCount} < ${ids.length}`, true);
  const inBranch = await app.evaluate<number>(pointCount);
  await app.send(KEYS.escape);
  await app.waitForValue(pointCount, ids.length);
  check('F shows one branch and Escape the whole map', true, `${inBranch} of ${ids.length} points`);

  for (const [isOpen, place, inPlace] of [
    [true, 'outline', "document.activeElement?.matches('[role=treeitem][aria-selected=true]')"],
    [false, 'map', "document.activeElement?.matches('[data-map-node][aria-current=true]')"],
  ] as const) {
    await setOutline(app, isOpen);
    // In the outline that is a control of the branch, on the map one that stays.
    await app.evaluate(`document.querySelector('[data-map-node][aria-current]').focus()`);
    await app.send(KEYS.f);
    await app.waitForValue(inPlace, true);
    await app.send(KEYS.escape);
    await app.waitForValue(pointCount, ids.length);
    await app.send(KEYS.z);
    await app.waitForValue(`${COVERED_COUNT} > 0`, true);
    await app.evaluate(`document.querySelector('[data-action="reveal"]').focus()`);
    await app.send(KEYS.escape);
    await app.waitForValue(COVERED_COUNT, 0);
    await app.waitForValue(inPlace, true);
    check(
      `focus moves to the ${place} when its control goes away and the outline is ${isOpen ? 'open' : 'closed'}`,
      true,
      'branch and Cover',
    );
  }

  await setOutline(app, true);
  await app.evaluate(`document.querySelector('[data-action="search"]').focus()`);
  for (const key of [KEYS.z, KEYS.f, KEYS.space, KEYS.good]) await app.send(key);
  await app.waitForValue(`document.querySelector('[data-action="search"]').value`, 'zf 3');
  const [covered, points] = [
    await app.evaluate<number>(COVERED_COUNT),
    await app.evaluate<number>(pointCount),
  ];
  check(
    'keys typed into the search field are only text',
    covered === 0 && points === ids.length && countReviews() === before,
    `"zf 3", ${covered} covered, ${countReviews() - before} new reviews`,
  );
  await app.send(KEYS.escape);
  await app.waitForValue(`document.querySelector('[data-action="search"]').value`, '');
}

const SINGLE_KEYS_OFF = `document.querySelector('[data-single-keys="false"]').ariaPressed`;

async function chooseSingleKeys(app: App, on: boolean): Promise<void> {
  await goTo(app, 'data');
  await app.click(`[data-single-keys="${on}"]`);
  await app.waitForValue(SINGLE_KEYS_OFF, String(!on));
  await waitFor(
    'singleKeys to be saved',
    () => readSavedSetting('singleKeys'),
    (value) => value === String(on),
  );
}

/** Leaves the setting off, so that the next start can show that it was kept. */
async function checkSingleKeysOff(app: App): Promise<void> {
  const reviews = () => Number(query(REVIEW_COUNT)[0]?.total);
  const before = reviews();
  // Of F and Z in the toolbar. The Command and Escape hints stay, because those keys do.
  const hintCount = `[...document.querySelectorAll('kbd')].filter(({ innerText }) => /^[FZ]$/.test(innerText.trim())).length`;
  await openMap(app);
  const hintsBefore = await app.evaluate<number>(hintCount);
  await chooseSingleKeys(app, false);
  await openMap(app);
  const ids = (await readNodes(app)).map(({ id }) => id);
  await app.send(KEYS.down);
  await app.waitForValue(SELECTED, ids[1]);
  for (const key of [KEYS.f, KEYS.z]) await app.send(key);
  // A key that still works comes last, so the ones before it have been handled.
  await app.send(KEYS.down);
  await app.waitForValue(SELECTED, ids[2]);
  const isWholeMap = (await readNodes(app)).length === ids.length;
  const covered = await app.evaluate<number>(COVERED_COUNT);

  await app.click('[data-action="cover"]');
  await app.waitForValue(`${COVERED_COUNT} > 0`, true);
  const total = await app.evaluate<number>(COVERED_COUNT);
  await app.send(KEYS.space);
  await app.send(KEYS.down);
  const revealed = total - (await app.evaluate<number>(COVERED_COUNT));
  await app.click('[data-action="reveal"]');
  await app.waitForValue(RATINGS_SHOWN, true);
  await app.send(KEYS.good);
  await app.send(KEYS.escape);
  await app.waitForValue(COVERED_COUNT, 0);
  const hints = await app.evaluate<number>(hintCount);
  check(
    'F, Z, Space and 3 do nothing with single-key shortcuts off',
    isWholeMap &&
      covered === 0 &&
      revealed === 0 &&
      reviews() === before &&
      hintsBefore === 2 &&
      hints === 0,
    `${covered} covered, ${revealed} uncovered, ${reviews() - before} new reviews, ${hints} of ${hintsBefore} hints`,
  );
  await openFirstExercise(app);
  await app.send(KEYS.h);
  // The button comes second: had H worked, two hints would be open.
  await app.click('[data-action="show-hint"]');
  await app.waitForValue(HINT_COUNT, '1');
  const mentions = await app.evaluate<number>(
    "document.querySelectorAll('[data-hints] kbd, [data-hints] [aria-keyshortcuts]').length",
  );
  check(
    'H does nothing and is not mentioned with single-key shortcuts off, but the button works',
    mentions === 0,
    `1 hint from the button, ${mentions} mentions`,
  );
  await app.send(DIGITS[2]);
  await app.waitForScreen('calendar');
  check('arrows, Escape and Command+2 work with single-key shortcuts off', true, 'all acted');
}

/** Presses a key that may do nothing, and gives the page time to do something wrong. */
async function pressAndSettle(app: App, key: object): Promise<void> {
  await app.send(key);
  await sleep(150);
  await settle(app);
}

async function checkDigits(app: App): Promise<void> {
  const [first = '', second = ''] = await app.evaluate<string[]>(SUBJECT_IDS);
  const active = `document.querySelector('${FIRST_SUBJECT}[aria-current="page"]')?.dataset.subjectId ?? null`;
  await goTo(app, GROUND);
  const opened: string[] = [];
  for (const [digit, screen, subjectId] of [
    [2, 'calendar', null],
    [2, GROUND, null],
    [2, 'calendar', null],
    [1, GROUND, null],
    [3, 'map', first],
    [4, 'map', second],
    [4, GROUND, null],
  ] as const) {
    await app.send(DIGITS[digit]);
    await app.waitForScreen(screen);
    await app.waitForValue(active, subjectId);
    if (screen === 'map') {
      await app.waitForValue('document.activeElement.localName', 'h1');
      await app.waitForValue('document.querySelector(\'[data-layout="ready"]\') !== null', true);
      // The next digit replaces the map together with this point.
      await app.evaluate(`document.querySelector('[data-map-node][tabindex="0"]').focus()`);
    }
    opened.push(`${digit} ${subjectId ?? screen}`);
  }
  await pressAndSettle(app, DIGITS[1]);
  const stays = await app.evaluate<string>(SCREEN);
  check(
    'Command+1 and Command+2 open the views and Command+3 on the subjects, and a second press returns to the assessments',
    stays === GROUND,
    `${opened.join(', ')}, and Command+1 stays on ${stays}`,
  );

  await goTo(app, 'calendar');
  const count = (await app.evaluate<string[]>(SUBJECT_IDS)).length;
  const strays: string[] = [];
  for (const digit of [3, 4, 5, 6, 7, 8, 9] as const) {
    if (digit - 2 <= count) continue;
    await pressAndSettle(app, DIGITS[digit]);
    const screen = await app.evaluate<string>(SCREEN);
    if (screen !== 'calendar') strays.push(`Command+${digit} opened ${screen}`);
  }
  checkAll(
    'Command with a digit beyond the last subject does nothing',
    `${count} subjects`,
    strays,
  );
}

const FILTER_HINT = `(document.querySelector('[data-filter-empty]')?.innerText.trim() ?? '')`;
const SUBJECT_IDS = `[...document.querySelectorAll('${FIRST_SUBJECT}')].map((row) => row.dataset.subjectId)`;
const SIDEBAR_ROWS = `[...document.querySelectorAll('[data-action^="go-"], ${FIRST_SUBJECT}')]
  .filter((row) => row.closest('main') === null)`;
const ACTIVE_ROWS = `${SIDEBAR_ROWS}.filter((row) => row.getAttribute('aria-current') === 'page')
  .map((row) => row.dataset.subjectId ?? row.dataset.action)`;

async function checkSidebar(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openAssessments(app);
  const rows = await app.evaluate<
    { name: string; mastery: string | null; top: number; right: number; text: string }[]
  >(`${SIDEBAR_ROWS}.map((row) => {
    const { top, right } = row.getBoundingClientRect();
    const { subjectId, action, mastery } = row.dataset;
    return { name: subjectId ?? action, mastery: mastery ?? null, top, right, text: row.innerText };
  })`);
  const subjects = query(TABLES.subjects).map(({ id }) => String(id));
  check(
    'the sidebar lists the two views, the subjects, the drop zone and the settings from top to bottom',
    isDeepStrictEqual(
      rows.map(({ name }) => name),
      ['go-assessments', 'go-calendar', ...subjects, 'go-intake', 'go-data'],
    ) &&
      rows.every(({ top }, index) => top > (rows[index - 1]?.top ?? -1)) &&
      rows.every(({ right }) => right <= 232),
    rows.map(({ name, top }) => `${name} at ${Math.round(top)}`).join(', '),
  );
  await checkBadges(app, 'after an import');

  const problems: string[] = [];
  const shown: string[] = [];
  for (const { name, mastery, text } of rows.filter((row) => row.mastery !== null)) {
    await openSubject(app, name);
    const readiness = await app.evaluate<string>(
      "document.querySelector('main [data-readiness]').dataset.readiness",
    );
    shown.push(`${name} ${mastery}%`);
    if (readiness !== mastery || !text.includes(`${mastery}%`)) {
      problems.push(`${name}: "${text}", data-mastery ${mastery}, data-readiness ${readiness}`);
    }
  }
  // The walkthrough has mastered a point of the first subject.
  if (Number(rows.find((row) => row.mastery !== null)?.mastery) <= 0) problems.push('nothing yet');
  checkAll(
    'a subject shows the same mastery beside its name and above its map',
    shown.join(', '),
    problems,
  );
}

interface Panel {
  readonly screen: Screen;
  /** The row of the sidebar that is active meanwhile. */
  readonly row: string;
  readonly open: (app: App) => Promise<void>;
}

/** Every screen but the assessments, which are the ground they close to, and the page of the Master. */
function everyPanel(first: string): readonly Panel[] {
  const inSidebar = SIDEBAR_PLACES.filter((place) => place !== GROUND).map((place) => ({
    screen: place,
    row: `go-${place}`,
    open: (app: App) => goTo(app, place),
  }));
  const ofSubject = COURSE_TABS.map((tab) => ({
    screen: tab,
    row: first,
    open: async (app: App) => {
      await openSubject(app, first);
      await goTo(app, tab);
    },
  }));
  return [
    ...inSidebar,
    ...ofSubject,
    { screen: 'study', row: first, open: openTopic },
    { screen: 'exercise', row: EXERCISE.subjectId, open: openExercises },
  ];
}

async function checkClosing(app: App): Promise<void> {
  // Escape would close an open chat first.
  await setChat(app, false);
  const [first = ''] = await app.evaluate<string[]>(SUBJECT_IDS);
  const problems: string[] = [];
  const panels = everyPanel(first);
  const has = (action: string) =>
    app.evaluate<boolean>(`document.querySelector('[data-action="${action}"]') !== null`);
  for (const { screen, row, open } of panels) {
    const target = row.startsWith('go-') ? `[data-action="${row}"]` : subjectRow(row);
    await open(app);
    const active = await app.evaluate<string[]>(ACTIVE_ROWS);
    if (!isDeepStrictEqual(active, [row])) problems.push(`${screen}: active is ${active}`);
    if (!(await has('close-panel'))) problems.push(`${screen}: no esc ×`);
    const hasBack = await has('back');
    if (screen === 'study' && !hasBack) problems.push('study: no Back');
    for (const [how, close] of [
      [
        'esc ×',
        () => app.evaluate(`document.querySelector('[data-action="close-panel"]')?.click()`),
      ],
      ['Escape', () => app.send(KEYS.escape)],
      ['its active row', () => app.click(target)],
      // From a topic it leads to the map, which is checked below.
      ...(hasBack && screen !== 'study'
        ? [['Back', () => app.click('[data-action="back"]')] as const]
        : []),
    ] as const) {
      await open(app);
      await close();
      await sleep(150);
      const after = await app.evaluate<string>(SCREEN);
      if (after !== GROUND) problems.push(`${how} leads from ${screen} to ${after}`);
    }
  }
  await goTo(app, GROUND);
  await pressAndSettle(app, KEYS.escape);
  await app.click('[data-action="go-assessments"]');
  await settle(app);
  const ground = {
    screen: await app.evaluate<string>(SCREEN),
    active: await app.evaluate<string[]>(ACTIVE_ROWS),
    bar: (await has('back')) || (await has('close-panel')),
  };
  if (!isDeepStrictEqual(ground, { screen: GROUND, active: ['go-assessments'], bar: false })) {
    problems.push(`the ground: ${JSON.stringify(ground)}`);
  }
  checkAll(
    'esc ×, Escape and the active row lead from every screen to the assessments, which stay and have no bar',
    panels.map(({ screen }) => screen).join(', '),
    problems,
  );

  await openTopic(app);
  await app.click('[data-action="back"]');
  await app.waitForScreen('map');
  check('Back leads from a topic to the map it was opened from', true, 'data-screen="map"');
}

interface CameraState {
  readonly scale: number;
  /** The point of the drawing in the middle of the canvas. */
  readonly middle: readonly number[];
  readonly width: number;
  readonly isSame: boolean;
}
const CAMERA = `(() => {
  const canvas = document.querySelector('[data-canvas]');
  window.__canvas ??= canvas;
  const { transform } = canvas.querySelector('svg').parentElement.style;
  const [x, y, scale] = transform.match(/-?[\\d.]+(?:e-?\\d+)?/g).map(Number);
  const { clientWidth: width, clientHeight: height } = canvas;
  return {
    scale, width, isSame: window.__canvas === canvas,
    middle: [(width / 2 - x) / scale, (height / 2 - y) / scale],
  };
})()`;

async function checkFullScreen(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openMap(app);
  await settle(app);
  await app.evaluate('delete window.__canvas');
  const { scale: fitted } = await app.evaluate<CameraState>(CAMERA);
  await app.click('[data-action="zoom-in"]');
  await settle(app);
  const before = await app.evaluate<CameraState>(CAMERA);
  await setFullScreen(app, true);
  await settle(app);
  const full = await app.evaluate<CameraState>(CAMERA);
  const shown = await app.evaluate<object>(`({
    sidebar: window.__audit.isShown('[data-action="go-assessments"], ${FIRST_SUBJECT}'),
    bar: window.__audit.isShown('[data-action="close-panel"], [data-course-tab]'),
    corner: window.__audit.isShown('${CORNER}'),
    pressed: document.querySelector('[data-action="full-screen"]').ariaPressed,
  })`);
  const title = await app.evaluate<string>("document.querySelector('h1').innerText");
  await photographStep(app, 'map-full');
  await app.send(KEYS.escape);
  await app.waitForValue(IS_FULL, false);
  await settle(app);
  const after = await app.evaluate<CameraState>(CAMERA);
  const screen = await app.evaluate<string>(SCREEN);
  check(
    'the full-screen map takes the window, names its subject and keeps the Master',
    isDeepStrictEqual(shown, { sidebar: false, bar: false, corner: true, pressed: 'true' }) &&
      title.endsWith(' · Mapa myśli') &&
      full.width > before.width + 200,
    `"${title}", the canvas grows from ${before.width}px to ${full.width}px`,
  );
  const isKept = ({ scale, middle, isSame }: CameraState) =>
    isSame &&
    scale === before.scale &&
    middle.every((value, axis) => Math.abs(value - (before.middle[axis] ?? Number.NaN)) <= 1);
  check(
    'the camera of the map survives full screen and the way back',
    before.scale > fitted && isKept(full) && isKept(after) && screen === 'map',
    [before, full, after]
      .map(({ scale, middle }) => `${scale} around ${middle.map(Math.round).join(', ')}`)
      .join(', then '),
  );
}

/** For a subject that nobody has opened yet. */
async function checkDrawer(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openSubject(app);
  await app.waitForValue(MAP_READY, 'ready');
  const read = () =>
    app.evaluate<object>(`({
      expanded: document.querySelector('[data-action="outline"]').ariaExpanded,
      pane: ${HAS_OUTLINE},
      search: document.querySelector('.outline-pane [data-action="search"]') !== null,
      items: document.querySelectorAll('.outline-pane [role="treeitem"]').length,
    })`);
  const closed = { expanded: 'false', pane: false, search: false, items: 0 };
  const items = await app.evaluate<number>("document.querySelectorAll('[data-map-node]').length");
  const atFirst = await read();
  await setOutline(app, true);
  const opened = await read();
  await photographStep(app, 'map-outline');
  await setFullScreen(app, true);
  const inFull = await read();
  await setFullScreen(app, false);
  await setOutline(app, false);
  const open = { expanded: 'true', pane: true, search: true, items };
  check(
    'the outline and the search are in a drawer, which is closed at first and stays open in full screen',
    isDeepStrictEqual([atFirst, opened, inFull, await read()], [closed, open, open, closed]) &&
      items > 1,
    `${JSON.stringify(atFirst)}, then ${JSON.stringify(opened)}`,
  );
}

async function checkSettings(app: App, file: ExportFile): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await goTo(app, 'data');
  const title = await app.evaluate<string>("document.querySelector('h1').innerText");
  await app.click('[data-action="open-provider"]');
  await app.waitForValue(HAS_CHAT, true);
  const [view, screen] = await app.evaluate<string[]>(`[${TUTOR_VIEW}, ${SCREEN}]`);
  check(
    'the settings open the provider in the chat and stay behind it',
    title === 'Ustawienia' && view === 'provider' && screen === 'data',
    `"${title}", the ${view} view over ${screen}`,
  );
  await setChat(app, false);

  await chooseFile(app, 'mindmap-backup.json', JSON.stringify(file));
  await app.waitForValue(IMPORT_STATE, 'ready');
  const steps: string[] = [];
  for (let press = 0; press < 2; press += 1) {
    await pressAndSettle(app, KEYS.escape);
    steps.push(await app.evaluate<string>(`${SCREEN} + ' ' + (${IMPORT_STATE} ?? 'closed')`));
  }
  check(
    'Escape first calls off an import that waits for a yes, then closes the settings',
    isDeepStrictEqual(steps, ['data idle', 'assessments closed']),
    steps.join(', then '),
  );
}

/** For a run that was started with `system` as the theme of the system. */
async function checkSystemTheme(app: App, system: Theme): Promise<void> {
  const shown = await app.evaluate<string[]>(`[${SYSTEM_THEME}, ${APPLIED_THEME}]`);
  await goTo(app, 'data');
  const pressed = await app.evaluate<string[]>(PRESSED_THEMES);
  check(
    `the saved choice System follows a ${system} system after a restart`,
    isDeepStrictEqual(shown, [system, system]) &&
      isDeepStrictEqual(pressed, ['system']) &&
      readSavedSetting('theme') === 'system',
    `the system is ${shown[0]}, the page ${shown[1]}, settings.theme = "${readSavedSetting('theme')}"`,
  );
}

/**
 * The native commands press and release at one point, so a drag is made of pointer events. Each goes
 * in alone, the way React sees those of a real mouse.
 */
async function dragHandle(app: App, handle: string, dx: number, dy: number): Promise<void> {
  const from = await app.evaluate<{ x: number; y: number }>(`(() => {
    const { x, y, width, height } = document.querySelector('[data-resize="${handle}"]').getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  for (const [type, part, buttons] of [
    ['pointerdown', 0, 1],
    ['pointermove', 0.5, 1],
    ['pointermove', 1, 1],
    ['pointerup', 1, 0],
  ] as const) {
    await app.evaluate(`document.querySelector('[data-resize="${handle}"]').dispatchEvent(
      new PointerEvent('${type}', {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        button: ${type === 'pointermove' ? -1 : 0}, buttons: ${buttons},
        clientX: ${from.x + dx * part}, clientY: ${from.y + dy * part},
      }))`);
    await settle(app);
  }
}

const CHAT_SIZE = `(() => {
  const { width, height } = document.querySelector('[data-chat-panel]').getBoundingClientRect();
  return [width, height];
})()`;

async function checkChatSize(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openMap(app);
  await setChat(app, true);
  const highest = WALKTHROUGH_LAYOUT.height - 112;
  const problems: string[] = [];
  const sizes: string[] = [];
  const expectSize = async (what: string, width: number, height: number) => {
    await settle(app);
    const [shownWidth = 0, shownHeight = 0] = await app.evaluate<number[]>(CHAT_SIZE);
    sizes.push(`${what} ${Math.round(shownWidth)}x${Math.round(shownHeight)}`);
    if (Math.abs(shownWidth - width) > 1 || Math.abs(shownHeight - height) > 1) {
      problems.push(`${what}: ${shownWidth}x${shownHeight}, not ${width}x${height}`);
    }
    const under = await app.evaluate<string[]>(
      '[...window.__audit.detailsProblems(), ...window.__audit.chatProblems()]',
    );
    problems.push(...under.map((problem) => `${what}: ${problem}`));
  };
  await expectSize('at first', 380, 500);
  for (const [handle, dx, dy, width, height] of [
    ['left', 30, 0, 350, 500],
    ['top', 0, -60, 350, 560],
    ['corner', 10, 20, 340, 540],
    ['corner', 900, 900, 320, 340],
    ['corner', -900, -900, 380, highest],
    ['top', 0, highest - 500, 380, 500],
  ] as const) {
    await dragHandle(app, handle, dx, dy);
    await expectSize(`${handle} by ${dx}, ${dy}`, width, height);
  }
  checkAll(
    'dragging the edges resizes the chat between 320x340 and 380 by the window less 112px, clear of the map details',
    sizes.join(', '),
    problems,
  );

  const selected = await app.evaluate<string>(SELECTED);
  const widthAndHeight = () => app.evaluate<number[]>(CHAT_SIZE);
  const start = await widthAndHeight();
  const moved: number[][] = [];
  const rings: boolean[] = [];
  for (const [handle, key] of [
    ['left', KEYS.right],
    ['left', KEYS.left],
    ['top', KEYS.up],
    ['top', KEYS.down],
  ] as const) {
    // WebKit shows a ring after a scripted focus only when a key was the last thing used.
    await app.send(KEYS.tab);
    await app.evaluate(`document.querySelector('[data-resize="${handle}"]').focus()`);
    await pressAndSettle(app, key);
    moved.push(await widthAndHeight());
    rings.push(await app.evaluate<boolean>('window.__audit.hasRing()'));
  }
  // An <hr> is a separator without a role attribute.
  const separators = await app.evaluate<number>(
    `document.querySelectorAll('hr[data-resize="left"]:not([role]), hr[data-resize="top"]:not([role])').length`,
  );
  const [narrow, wide, high, low] = moved;
  const [width = 0, height = 0] = start;
  check(
    'the arrow keys move the left and the top edge of the chat and leave the map alone',
    separators === 2 &&
      (narrow?.[0] ?? width) < width &&
      isDeepStrictEqual(wide, start) &&
      (high?.[1] ?? height) > height &&
      isDeepStrictEqual(low, start) &&
      rings.every(Boolean) &&
      (await app.evaluate<string>(SELECTED)) === selected,
    [start, ...moved].map((size) => size.map(Math.round).join('x')).join(', '),
  );

  await app.click('[data-action="close-chat"]');
  await app.waitForValue(HAS_CHAT, false);
  await settle(app);
  const isBack = await app.evaluate<boolean>(
    `document.activeElement === document.querySelector('${CORNER}')`,
  );
  const collapsed = await app.evaluate<string>(`document.querySelector('${CORNER}').ariaExpanded`);
  await setChat(app, true);
  await settle(app);
  const isIn = await app.evaluate<boolean>(
    "document.querySelector('[data-chat-panel]').contains(document.activeElement)",
  );
  check(
    'opening the chat moves the focus into it, and closing it gives the focus back to the Master',
    isIn && isBack && collapsed === 'false',
    `aria-expanded="${collapsed}" when closed`,
  );
  await setChat(app, false);
}

/** What the critique of the first design asked for, by its rule in the design system or its note. */
async function checkCritique(app: App): Promise<void> {
  await checkTargets(app);
  await checkQuietTexts(app);
  await checkGlyphs(app);
  await checkSmallWindow(app);
}

async function checkTargets(app: App): Promise<void> {
  const problems: string[] = [];
  const rings: string[] = [];
  const toolbar = ['outline', 'focus', 'cover', 'zoom-out', 'zoom-in', 'zoom-fit', 'full-screen'];
  const actions = (names: readonly string[]) => names.map((name) => `[data-action="${name}"]`);
  const bar = actions(['close-panel']);
  const places: readonly { name: string; open: () => Promise<void>; targets: string[] }[] = [
    {
      name: 'assessments',
      open: () => openAssessments(app),
      targets: [
        ...SIDEBAR_PLACES.map((place) => `[data-action="go-${place}"]`),
        FIRST_SUBJECT,
        ...actions(['filter-subjects', 'quick-add', 'add-entry', 'toggle-chat']),
      ],
    },
    {
      name: 'subject filter',
      open: () => typeInto(app, 'filter-subjects', 'stat'),
      targets: [FIRST_SUBJECT, ...actions(['filter-subjects']), CLEAR_FILTER],
    },
    {
      name: 'map',
      open: async () => {
        await openMap(app);
        await setOutline(app, true);
      },
      targets: [
        ...bar,
        '[data-course-tab]',
        '[role="treeitem"]',
        ...actions([...toolbar, 'search']),
      ],
    },
    {
      name: 'full-screen map',
      open: () => setFullScreen(app, true),
      targets: ['[role="treeitem"]', ...actions([...toolbar, 'search', 'toggle-chat'])],
    },
    { name: 'topic', open: () => openTopic(app), targets: [...bar, ...actions(['back'])] },
    {
      name: 'chat',
      open: () => setChat(app, true),
      targets: actions([
        'expand-chat',
        'tutor-provider',
        'close-chat',
        'tutor-question',
        'send-question',
      ]),
    },
    {
      name: 'page of the Master',
      open: () => expandChat(app),
      targets: [
        ...bar,
        ...actions(['back', 'chat-subject', 'tutor-provider', 'tutor-question', 'send-question']),
      ],
    },
  ];
  for (const theme of THEMES) {
    await applyLayout(app, { ...WALKTHROUGH_LAYOUT, theme });
    for (const { name, open, targets } of places) {
      await open();
      await app.evaluate('document.activeElement.blur()');
      await settle(app);
      const small = await app.evaluate<string[]>(
        `window.__audit.targetProblems(${JSON.stringify(targets)})`,
      );
      const resting = await app.evaluate<string[]>('window.__audit.restingRings()');
      problems.push(...small.map((problem) => `${name}, ${theme}: ${problem}`));
      rings.push(...resting.map((problem) => `${name}, ${theme}: ${problem}`));
    }
  }
  checkAll(
    'MM-05: the rows, tabs, bars and buttons that the pictures draw smaller are at least 44x44',
    places.map(({ name, targets }) => `${name} ${targets.length}`).join(', '),
    problems,
  );

  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openAssessments(app);
  await app.evaluate(`${QUICK_ADD_FIELD}.focus()`);
  await pressAndSettle(app, KEYS.tab);
  const reached = await app.evaluate<string>('document.activeElement.dataset.action ?? null');
  if (reached !== 'add-entry') rings.push(`Tab leads from the field to ${reached}`);
  if (!(await app.evaluate<boolean>('window.__audit.focusHasRing()'))) {
    rings.push('no ring on the button after Tab');
  }
  checkAll('MM-01: a focus ring shows only on what the keyboard reached', 'both themes', rings);
}

async function checkQuietTexts(app: App): Promise<void> {
  const problems: string[] = [];
  for (const theme of THEMES) {
    await applyLayout(app, { ...WALKTHROUGH_LAYOUT, theme });
    for (const [place, selector, open] of [
      [
        'assessments',
        '[data-completed] [data-entry-id][data-done="true"]',
        async () => {
          await goTo(app, 'assessments');
          await app.evaluate(
            "document.querySelector('details[data-completed]').setAttribute('open', '')",
          );
        },
      ],
      ['data', '.attribution', () => goTo(app, 'data')],
      ['subject filter', '[data-filter-empty]', () => typeInto(app, 'filter-subjects', 'xyz')],
      [
        'page of the Master',
        '[data-provider-name]',
        async () => {
          await clearFilter(app);
          await setChat(app, true);
          await expandChat(app);
        },
      ],
    ] as const) {
      await open();
      await settle(app);
      const found = await app.evaluate<string[]>(
        `window.__audit.quietTextProblems(${JSON.stringify(selector)})`,
      );
      problems.push(...found.map((problem) => `${place}, ${theme}: ${problem}`));
    }
  }
  checkAll(
    'critique 4: completed rows, the named source, the hint of an empty filter and the provider are in text-secondary at opacity 1',
    'on the assessments, in the settings, in the sidebar and on the page of the Master, in both themes',
    problems,
  );
}

async function checkGlyphs(app: App): Promise<void> {
  const problems: string[] = [];
  const pressing = pressingEntries();
  const expected = pressing.map((entry) => ({
    id: entry.id,
    filled: isOpen(entry) ? riskOf(entry).filled : 0,
    all: isOpen(entry) ? 8 : 0,
  }));
  let warnings: SubjectWarning[] = [];
  for (const theme of THEMES) {
    await applyLayout(app, { ...WALKTHROUGH_LAYOUT, theme });
    await openAssessments(app);
    await settle(app);
    const urgent = await app.evaluate<object[]>(
      `${JSON.stringify(expected.map(({ id }) => id))}.map((id) => {
        const row = document.querySelector('[data-entry-id="' + id + '"]');
        return {
          id: row?.dataset.entryId ?? null,
          filled: row?.querySelectorAll('[data-segment="filled"]').length,
          all: row?.querySelectorAll('[data-segment]').length,
        };
      })`,
    );
    const { risks } = await app.evaluate<PageProblems>('window.__audit.findProblems()');
    warnings = await app.evaluate<SubjectWarning[]>(SUBJECT_WARNINGS);
    if (!isDeepStrictEqual(urgent, expected)) {
      problems.push(`${theme}: ${JSON.stringify(urgent)}, not ${JSON.stringify(expected)}`);
    }
    problems.push(...[...risks, ...wrongWarnings(warnings)].map((text) => `${theme}: ${text}`));
  }
  if (!warnings.some(({ risk }) => risk !== null)) problems.push('no subject is marked');
  checkAll(
    'MM-14: urgent assessments show 8 outlined segments, and a subject is marked by a glyph and a name',
    `${pressing.length} urgent, ${warnings.map(({ glyph, label }) => `${glyph} "${label}"`).join(', ')}`,
    problems,
  );
}

async function checkSmallWindow(app: App): Promise<void> {
  const problems: string[] = [];
  const sizes: string[] = [];
  for (const layout of LAYOUTS.filter(({ width }) => width === 1280)) {
    await applyLayout(app, layout);
    await openMap(app);
    await setChat(app, true);
    await settle(app);
    const name = `${layout.theme}, ${layout.locale}`;
    const covered = await app.evaluate<string[]>(
      `window.__audit.underChat(['[data-action="close-panel"]', '[data-course-tab]', '${CORNER}'])`,
    );
    problems.push(...covered.map((selector) => `${name}: the chat covers ${selector}`));
    await dragHandle(app, 'corner', -900, -900);
    const [width = 0, height = 0] = await app.evaluate<number[]>(CHAT_SIZE);
    sizes.push(`${width}x${height}`);
    if (width > 380 || height > layout.height - 112) problems.push(`${name}: ${width}x${height}`);
    const found = await app.evaluate<string[]>('window.__audit.chatProblems()');
    problems.push(...found.map((problem) => `${name}: ${problem}`));
    if (await app.evaluate<boolean>('window.__audit.hasOverflow()')) {
      problems.push(`${name}: the page scrolls sideways`);
    }
    await dragHandle(app, 'top', 0, height - 500);
  }
  checkAll(
    'critique 7: at 1280x800 the chat stays within 380x688, and in its first size off the bar and the tabs',
    `at most ${[...new Set(sizes)].join(', ')}`,
    problems,
  );
}

const LAYERS = `({
  definition: document.querySelector('[data-term-popover]') !== null,
  chat: ${HAS_CHAT},
  cover: ${COVERED_COUNT} > 0,
  branch: document.querySelector('[data-action="focus"]')?.ariaPressed === 'true',
  full: ${IS_FULL},
  screen: ${SCREEN},
})`;
const TERM_CHIP = '[data-chat-panel] [data-term-chip]';

/** Needs an answer with a term in the chat of the subject. */
async function checkEscapeOrder(app: App, singleKeys: boolean): Promise<void> {
  await setChat(app, false);
  await chooseSingleKeys(app, singleKeys);
  await openMap(app, TUTOR_SUBJECT);
  await selectBranch(app);
  await app.click('[data-action="focus"]');
  await app.click('[data-action="cover"]');
  await setFullScreen(app, true);
  await setChat(app, true);
  await app.click(TERM_CHIP);
  await settle(app);
  const all = {
    definition: true,
    chat: true,
    cover: true,
    branch: true,
    full: true,
    screen: 'map',
  };
  const expected = [
    all,
    { ...all, definition: false },
    { ...all, definition: false, chat: false },
    { ...all, definition: false, chat: false, cover: false },
    { ...all, definition: false, chat: false, cover: false, branch: false },
    { ...all, definition: false, chat: false, cover: false, branch: false, full: false },
    {
      definition: false,
      chat: false,
      cover: false,
      branch: false,
      full: false,
      screen: GROUND,
    },
  ];
  const shown = [await app.evaluate<object>(LAYERS)];
  while (shown.length < expected.length) {
    await pressAndSettle(app, KEYS.escape);
    shown.push(await app.evaluate<object>(LAYERS));
  }
  checkAll(
    `MM-07: Escape closes the definition, the chat, Cover, the branch, full screen and the map in turn with single keys ${singleKeys ? 'on' : 'off'}`,
    `${expected.length - 1} presses`,
    expected.flatMap((layers, press) =>
      isDeepStrictEqual(shown[press], layers)
        ? []
        : [`after ${press}: ${JSON.stringify(shown[press])}`],
    ),
  );
}

async function checkEscapeInFields(app: App): Promise<void> {
  const problems: string[] = [];
  await goTo(app, 'assessments');
  // Escape from anywhere else would close it.
  await setChat(app, true);
  await typeInto(app, 'quick-add', 'szkic');
  await app.evaluate(`${QUICK_ADD_FIELD}.focus()`);
  await pressAndSettle(app, KEYS.escape);
  const after = await app.evaluate<object>(
    `({ screen: ${SCREEN}, chat: ${HAS_CHAT}, text: ${QUICK_ADD_FIELD}?.value ?? null })`,
  );
  if (!isDeepStrictEqual(after, { screen: 'assessments', chat: true, text: 'szkic' })) {
    problems.push(JSON.stringify(after));
  }
  await typeInto(app, 'quick-add', '');
  for (const [place, key] of [
    ['assessments', '⌘1'],
    ['calendar', '⌘2'],
  ] as const) {
    const row = await app.evaluate<string>(
      `document.querySelector('[data-action="go-${place}"]').innerText`,
    );
    if (!row.includes(key)) problems.push(`no ${key} beside the ${place}: ${row}`);
  }
  checkAll(
    'MM-07: Escape typed in the quick add does nothing, and the sidebar names the Command keys',
    'the chat stays open beside the text, ⌘1 and ⌘2',
    problems,
  );

  await openTutor(app, TUTOR_SUBJECT);
  await goTo(app, 'calendar');
  await typeInto(app, 'tutor-question', 'szkic');
  await app.click(TERM_CHIP);
  await settle(app);
  const steps: object[] = [];
  for (let press = 0; press < 2; press += 1) {
    await app.evaluate(`${QUESTION_FIELD}.focus()`);
    await pressAndSettle(app, KEYS.escape);
    steps.push(await app.evaluate<object>(LAYERS));
  }
  await setChat(app, true);
  const draft = await app.evaluate<string>(`${QUESTION_FIELD}.value`);
  await typeInto(app, 'tutor-question', '');
  const rest = { cover: false, branch: false, full: false, screen: 'calendar' };
  check(
    'MM-07: Escape in the question closes the definition, then the chat, and keeps the draft and the screen',
    isDeepStrictEqual(steps, [
      { definition: false, chat: true, ...rest },
      { definition: false, chat: false, ...rest },
    ]) && draft === 'szkic',
    `${steps.map((step) => JSON.stringify(step)).join(', then ')}, "${draft}"`,
  );
}

async function checkChatStays(app: App): Promise<void> {
  await openTutor(app, TUTOR_SUBJECT);
  await typeInto(app, 'tutor-question', 'szkic');
  await app.evaluate("window.__panel = document.querySelector('[data-chat-panel]')");
  const visited: string[] = [];
  const problems: string[] = [];
  const see = async (where: string) => {
    await settle(app);
    visited.push(where);
    const isSame = await app.evaluate<boolean>(
      `document.querySelector('[data-chat-panel]') === window.__panel && ${QUESTION_FIELD}?.value === 'szkic'`,
    );
    if (!isSame) problems.push(`lost on ${where}`);
  };
  await setFullScreen(app, true);
  await see('the full-screen map');
  await setFullScreen(app, false);
  for (const place of [...COURSE_TABS, ...SIDEBAR_PLACES]) {
    await goTo(app, place);
    await see(place);
  }
  await typeInto(app, 'tutor-question', '');
  checkAll('the chat stays open with its draft on every screen', visited.join(', '), problems);
}

const chooseChatSubject = (app: App, subjectId: string) =>
  chooseOption(app, 'select[data-action="chat-subject"]', subjectId);

async function checkSubjectPicker(app: App): Promise<void> {
  await openTutor(app, TUTOR_SUBJECT);
  const problems: string[] = [];
  for (const place of [...COURSE_TABS, ...SIDEBAR_PLACES]) {
    await goTo(app, place);
    const isOffered = await app.evaluate<boolean>(`${SUBJECT_PICKER} !== null`);
    if (isOffered !== isInSidebar(place)) {
      problems.push(`${isOffered ? 'offered' : 'missing'} on ${place}`);
    }
  }
  await goTo(app, 'calendar');
  const ids = await app.evaluate<string[]>(SUBJECT_IDS);
  const options = await app.evaluate<string[]>(
    `[...${SUBJECT_PICKER}.options].map(({ value }) => value)`,
  );
  if (!isDeepStrictEqual(options, ids)) problems.push(`offers ${options}, not ${ids}`);
  const chosen: string[] = [];
  for (const subjectId of [FALLBACK_SUBJECT, TUTOR_SUBJECT]) {
    await chooseChatSubject(app, subjectId);
    const expected = messagesOf(subjectId).map(({ sent_at }) => sent_at);
    const shown = (await app.evaluate<ShownMessage[]>(SHOWN_MESSAGES)).map(({ sentAt }) => sentAt);
    const [screen, value] = await app.evaluate<string[]>(`[${SCREEN}, ${SUBJECT_PICKER}.value]`);
    chosen.push(`${value} with ${shown.length} messages`);
    if (screen !== 'calendar' || value !== subjectId || !isDeepStrictEqual(shown, expected)) {
      problems.push(
        `${subjectId}: ${value} on ${screen}, ${shown.length} of ${expected.length} messages`,
      );
    }
  }
  checkAll(
    'the chat changes its subject on the screens without one of their own, and the screen stays',
    chosen.join(', then '),
    problems,
  );
  await setChat(app, false);
}

/** Longer than the Master waits to see whether a click on an open chat is the first of two. */
const CORNER_CLICK_MS = 600;

/**
 * The native command has no click count, so a double click is made of the events of a real one. Timers
 * of the page send them, because each has to be handled before the next, as fast as a hand clicks.
 */
async function doubleClickCorner(app: App): Promise<void> {
  await app.evaluate(`[['click', 1], ['click', 2], ['dblclick', 2]].forEach(([type, detail], index) =>
    setTimeout(() => document.querySelector('${CORNER}')?.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, detail })), 60 * index))`);
}

/** Needs a provider, so that the chat has a question field. */
async function checkProfessorOpens(app: App): Promise<void> {
  await setChat(app, false);
  await goTo(app, 'calendar');
  await clickAt(app, CORNER);
  await app.waitForValue(HAS_CHAT, true);
  await settle(app);
  const size = await app.evaluate<number[]>(CHAT_SIZE);
  await clickAt(app, CORNER);
  await app.waitForValue(HAS_CHAT, false);
  const screen = await app.evaluate<string>(SCREEN);
  check(
    'one click on the Master opens the floating chat at 380x500, and another one closes it',
    isDeepStrictEqual(size, [380, 500]) && screen === 'calendar',
    `${size.join('x')} over the ${screen}`,
  );

  const problems: string[] = [];
  const field = `(() => {
    const { width, height } = ${QUESTION_FIELD}.getBoundingClientRect();
    return [width, height];
  })()`;
  const onPage = `({
    screen: ${SCREEN},
    page: document.querySelector('main [data-professor-page]') !== null,
    chat: ${HAS_CHAT},
    corner: document.querySelector('${CORNER}') !== null,
    isTyping: document.activeElement === ${QUESTION_FIELD},
  })`;
  const expected = { screen: 'professor', page: true, chat: false, corner: false, isTyping: true };
  let narrow: number[] = [];
  let wide: number[] = [];
  for (const [how, isOpen, open] of [
    ['a double click', false, () => doubleClickCorner(app)],
    ['a double click over an open chat', true, () => doubleClickCorner(app)],
    [
      'Enter on the expand button',
      true,
      async () => {
        narrow = await app.evaluate<number[]>(field);
        await app.evaluate(`document.querySelector('[data-action="expand-chat"]').focus()`);
        await app.send(KEYS.enter);
      },
    ],
  ] as const) {
    await setChat(app, isOpen);
    await goTo(app, 'calendar');
    if (isOpen) await app.waitForValue(TUTOR_STATUS, 'ready');
    await open();
    await app.waitForScreen('professor');
    await sleep(CORNER_CLICK_MS);
    await settle(app);
    const shown = await app.evaluate<object>(onPage);
    if (!isDeepStrictEqual(shown, expected)) problems.push(`${how}: ${JSON.stringify(shown)}`);
    wide = await app.evaluate<number[]>(field);
  }
  checkAll(
    'a double click on the Master and the expand button open his page, without the floating chat and ready to type',
    'a double click with the chat closed and open, the button with Enter',
    problems,
  );
  const [width = 0, height = 0] = narrow;
  check(
    'the page has more room for a question than the floating chat',
    width > 0 && (wide[0] ?? 0) > width && (wide[1] ?? 0) > height,
    `the field grows from ${narrow.map(Math.round).join('x')} to ${wide.map(Math.round).join('x')}`,
  );
}

async function checkProfessorBack(app: App): Promise<void> {
  const behind = `({
    ...${LAYERS},
    outline: ${HAS_OUTLINE},
    points: [...document.querySelectorAll('[data-map-node]')].map((node) => node.dataset.mapNode),
    selected: ${SELECTED} ?? null,
    covered: ${COVERED_COUNT},
    card: ${CARD_ID} ?? null,
    ratings: ${RATINGS_SHOWN},
    hints: ${HINT_COUNT} ?? null,
    days: [...document.querySelectorAll('[data-day]')].map(({ dataset }) => dataset.day),
    quickAdd: ${QUICK_ADD_FIELD}?.value ?? null,
    active: ${ACTIVE_ROWS},
    headings: [...document.querySelectorAll('main :is(h1, h2)')].map(({ innerText }) => innerText.trim()),
  })`;
  const read = async () => {
    if ((await app.evaluate<string>(SCREEN)) === 'map') await app.waitForValue(MAP_READY, 'ready');
    await settle(app);
    return app.evaluate<{ screen: Screen }>(behind);
  };
  const places: Record<string, () => Promise<unknown>> = {
    'a covered branch in full screen': async () => {
      await openMap(app, TUTOR_SUBJECT);
      await selectBranch(app);
      await app.click('[data-action="focus"]');
      await app.click('[data-action="cover"]');
      await setFullScreen(app, true);
      await setOutline(app, true);
    },
    'a topic with its explanation': () => openTopic(app),
    'an uncovered review card': async () => {
      await openSubject(app, TUTOR_SUBJECT);
      await goTo(app, 'review');
      await app.click('[data-action="reveal"]');
      await app.waitForValue(RATINGS_SHOWN, true);
    },
    'an exercise with a hint': async () => {
      await openFreshExercise(app);
      await app.click('[data-action="show-hint"]');
      await app.waitForValue(HINT_COUNT, '1');
    },
    'a week of the calendar': async () => {
      await goTo(app, 'calendar');
      await app.click('[data-calendar-view="week"]');
      await app.waitForValue("document.querySelectorAll('[data-day]').length", 7);
    },
    'a line in the quick add': async () => {
      await openAssessments(app);
      await typeInto(app, 'quick-add', 'szkic');
    },
    'the material studio': () => goTo(app, 'intake'),
    'the settings': () => goTo(app, 'data'),
  };
  const problems: string[] = [];
  for (const [place, open] of Object.entries(places)) {
    await setChat(app, false);
    await open();
    await setChat(app, true);
    const before = await read();
    await expandChat(app);
    await leavePage(app, before.screen);
    const after = await read();
    if (!isDeepStrictEqual(after, before)) {
      problems.push(`${place}: ${JSON.stringify(after)}, not ${JSON.stringify(before)}`);
    }
  }
  await openAssessments(app);
  checkAll(
    'Back leads from the page of the Master to the screen behind it as it was, with the chat open',
    Object.keys(places).join(', '),
    problems,
  );
}

/** What was open behind the page belongs to the old subject, so only its map may come back. */
async function checkProfessorSubject(app: App): Promise<void> {
  const problems: string[] = [];
  const ids = await app.evaluate<string[]>(SUBJECT_IDS);
  const places: Partial<Record<Screen, () => Promise<unknown>>> = {
    map: () => openMap(app, TUTOR_SUBJECT),
    study: async () => {
      await openMap(app, TUTOR_SUBJECT);
      await selectBranch(app);
      await app.click('[data-action="read-topic"]');
      await app.waitForScreen('study');
    },
    review: async () => {
      await openSubject(app, TUTOR_SUBJECT);
      await goTo(app, 'review');
    },
    calendar: async () => {
      await openSubject(app, TUTOR_SUBJECT);
      await goTo(app, 'calendar');
    },
  };
  for (const [place, open] of Object.entries(places)) {
    await setChat(app, false);
    await open();
    await setChat(app, true);
    await expandChat(app);
    const options = await app.evaluate<string[]>(
      `[...${SUBJECT_PICKER}.options].map(({ value }) => value)`,
    );
    if (!isDeepStrictEqual(options, ids)) problems.push(`over ${place} it offers ${options}`);
    await chooseChatSubject(app, FALLBACK_SUBJECT);
    const expected = messagesOf(FALLBACK_SUBJECT).map(({ sent_at }) => sent_at);
    const shown = (await app.evaluate<ShownMessage[]>(SHOWN_MESSAGES)).map(({ sentAt }) => sentAt);
    const value = await app.evaluate<string>(`${SUBJECT_PICKER}.value`);
    if (value !== FALLBACK_SUBJECT || !isDeepStrictEqual(shown, expected)) {
      problems.push(`over ${place}: ${value}, ${shown.length} of ${expected.length} messages`);
    }
    await app.click('[data-action="back"]');
    await app.waitForValue(HAS_CHAT, true);
    const after = await app.evaluate<object>(`({ screen: ${SCREEN}, active: ${ACTIVE_ROWS} })`);
    const left =
      place === 'calendar'
        ? { screen: 'calendar', active: ['go-calendar'] }
        : { screen: 'map', active: [FALLBACK_SUBJECT] };
    if (!isDeepStrictEqual(after, left)) {
      problems.push(`Back over ${place} leads to ${JSON.stringify(after)}`);
    }
  }
  checkAll(
    'another subject chosen on the page of the Master brings its conversation, and its map in place of the old course',
    `${ids.length} subjects over ${Object.keys(places).join(', ')}`,
    problems,
  );
}

/** Needs an answer with a term in the chat of the subject. */
async function checkProfessorClosing(app: App): Promise<void> {
  const rest = { cover: false, branch: false, full: false };
  const openOver = async (place: SidebarPlace) => {
    await openTutor(app, TUTOR_SUBJECT);
    await goTo(app, place);
    await expandChat(app);
  };
  const steps: string[] = [];
  const problems: string[] = [];
  for (const isTyping of [true, false]) {
    const from = isTyping ? 'the question field' : 'the definition';
    await openOver('calendar');
    await typeInto(app, 'tutor-question', 'szkic');
    await app.click('[data-professor-page] [data-term-chip]');
    await settle(app);
    const shown = [await app.evaluate<object>(LAYERS)];
    for (let press = 0; press < 2; press += 1) {
      if (isTyping) await app.evaluate(`${QUESTION_FIELD}.focus()`);
      await pressAndSettle(app, KEYS.escape);
      shown.push(await app.evaluate<object>(LAYERS));
    }
    const expected = [
      { definition: true, chat: false, ...rest, screen: 'professor' },
      { definition: false, chat: false, ...rest, screen: 'professor' },
      { definition: false, chat: false, ...rest, screen: GROUND },
    ];
    await setChat(app, true);
    const draft = await app.evaluate<string>(`${QUESTION_FIELD}.value`);
    await typeInto(app, 'tutor-question', '');
    steps.push(`from ${from}`);
    if (!isDeepStrictEqual(shown, expected) || draft !== 'szkic') {
      problems.push(
        `from ${from}: ${shown.map((step) => JSON.stringify(step)).join(', ')}, "${draft}"`,
      );
    }
  }
  checkAll(
    'MM-07: Escape on the page of the Master closes the definition, then the page and the chat, and keeps the draft',
    `${steps.join(' and ')}, to the assessments`,
    problems,
  );

  const ways: string[] = [];
  const strays: string[] = [];
  for (const [how, leave, expected] of [
    [
      'esc ×',
      () => app.click('[data-action="close-panel"]'),
      { screen: GROUND, chat: false, corner: true },
    ],
    [
      'the row of the calendar',
      () => app.click('[data-action="go-calendar"]'),
      { screen: 'calendar', chat: true, corner: true },
    ],
    [
      'Command+2',
      async () => {
        await app.evaluate('document.activeElement.blur()');
        await app.send(DIGITS[2]);
      },
      { screen: 'calendar', chat: true, corner: true },
    ],
  ] as const) {
    await openOver('intake');
    await leave();
    await sleep(150);
    await settle(app);
    const shown = await app.evaluate<object>(
      `({ screen: ${SCREEN}, chat: ${HAS_CHAT}, corner: document.querySelector('${CORNER}') !== null })`,
    );
    ways.push(how);
    if (!isDeepStrictEqual(shown, expected)) strays.push(`${how}: ${JSON.stringify(shown)}`);
  }
  checkAll(
    'esc × closes the page of the Master with the chat, and the sidebar leads on with the chat open',
    ways.join(', '),
    strays,
  );
}

/** Wheel events are scripted, because AppKit offers no way to make a pinch. */
async function checkZoom(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openMap(app);
  const wheel = (init: object) =>
    app.evaluate(`document.querySelector('[data-canvas]').dispatchEvent(
      new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 800, clientY: 400, ...${JSON.stringify(init)} }))`);
  const drawing = "document.querySelector('[data-canvas] svg').parentElement.style.transform";
  const start = await app.evaluate<string>(drawing);
  await wheel({ deltaX: 30, deltaY: 40 });
  await app.waitForValue(`${drawing} !== ${JSON.stringify(start)}`, true);
  const panned = await app.evaluate<string>(drawing);
  await wheel({ deltaY: -60, ctrlKey: true });
  await app.waitForValue(`${drawing} !== ${JSON.stringify(panned)}`, true);
  const zoomed = await app.evaluate<string>(drawing);
  const scaleOf = (transform: string) => Number(/scale\(([\d.]+)\)/.exec(transform)?.[1]);
  check(
    'the wheel pans the map and zooms it with Control',
    scaleOf(panned) === scaleOf(start) && scaleOf(zoomed) > scaleOf(panned),
    `${start}, then ${panned}, then ${zoomed}`,
  );
  await photographStep(app, 'zoomed-in');
  await app.click('[data-action="zoom-fit"]');
  await photographStep(app, 'whole-map');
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

type MaterialFormat = keyof typeof MARKERS;

interface MaterialFile {
  readonly format: Exclude<MaterialFormat, 'transcript'>;
  readonly name: string;
  readonly path: string;
  /** Dropped on the window, or picked in the open dialog. */
  readonly by: 'drop' | 'choose';
}

const MATERIAL_FOLDER = join(ARTIFACTS, 'materials');
const materialFile = (
  format: MaterialFile['format'],
  name: string,
  by: MaterialFile['by'] = 'choose',
): MaterialFile => ({ format, name, path: join(MATERIAL_FOLDER, name), by });
/** Printed by Chrome, unlike the others, which the script writes. */
const PDF = materialFile('pdf', 'wyklad-kowalski.pdf', 'drop');
const LECTURE = materialFile('text', 'wyklad-vat.txt');
const MATERIAL_FILES = [
  PDF,
  materialFile('pptx', 'odwolanie-kowalski.pptx'),
  materialFile('markdown', 'notatki-kowalski.md'),
  LECTURE,
];

function writeMaterials(): void {
  mkdirSync(MATERIAL_FOLDER, { recursive: true });
  const fixture = readFileSync(join(PROJECT, 'src-tauri/tests/fixtures/chrome-lecture.pdf'));
  const contents = { pdf: fixture, pptx: presentation(), markdown: MARKDOWN, text: PLAIN_TEXT };
  for (const { format, path } of MATERIAL_FILES) writeFileSync(path, contents[format]);
}

const dataOf = (name: string) => {
  const attribute = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  return `(document.querySelector('[data-${attribute}]')?.dataset.${name} ?? null)`;
};
const GATE_STATUSES = `[...document.querySelectorAll('[data-gate]')].map((gate) => gate.dataset.gateStatus)`;
const ALL_PASSED = ['passed', 'passed', 'passed', 'passed'];
const NO_EXERCISES = ['passed', 'not-required', 'passed', 'passed'];
/** Word for word from the design of A5-v2. */
const OPTIONAL_GATE = {
  pl: '✓ Próba wzoru (opcjonalna) — N/A',
  en: '✓ Formula dry-run (optional) — N/A',
};
const INTAKE_ACTIONS = ['apply-set', 'export-set', 'open-pull-request'];
const BLOCKED_ACTIONS = `${JSON.stringify(INTAKE_ACTIONS)}.filter((action) =>
  document.querySelector(\`[data-action="\${action}"]\`).ariaDisabled === 'true')`;
const TAB_NAMES = `[...document.querySelectorAll('[data-intake-tab]')].map((tab) => tab.innerText.trim())`;
const ALERT_COUNT = `[...document.querySelectorAll('[role="alert"]')].filter((alert) => alert.innerText.trim() !== '').length`;
const CARD_ID = "document.querySelector('[data-card-id]')?.dataset.cardId";
const CARD_TEXT = "document.querySelector('[data-card-id]').innerText";

const inField = (name: string) => `[data-field="${name}"]`;
async function fillFields(app: App, fields: Readonly<Record<string, string>>): Promise<void> {
  for (const [name, text] of Object.entries(fields)) await fillIn(app, inField(name), text);
}

/** WebKit may still be scrolling to the field that Tab reached last, and that undoes one scroll. */
async function scrollToTop(app: App): Promise<void> {
  await waitFor(
    'the screen to stay at its top',
    async () => {
      await app.evaluate(`document.querySelector('main').scrollTo(0, 0)`);
      await sleep(100);
      return app.evaluate<number>(`document.querySelector('main').scrollTop`);
    },
    (top) => top === 0,
  );
}

async function openIntake(app: App): Promise<void> {
  await goTo(app, 'intake');
  await scrollToTop(app);
}

const savedIntake = () => {
  const [row] = query('SELECT * FROM intake_draft');
  return row === undefined
    ? null
    : { content: JSON.parse(String(row.content)), appliedAt: row.applied_at };
};

const openTab = async (app: App, tab: string) => {
  await app.click(`[data-intake-tab="${tab}"]`);
  await app.waitForValue(dataOf('editor'), tab);
};

/** Presses a control the way the keyboard does, and notes when the focus falls out of the page. */
async function press(app: App, selector: string, lost: string[]): Promise<void> {
  await waitFor(
    `${selector} to take the focus`,
    () =>
      app.evaluate<boolean>(`(() => {
        const control = document.querySelector(${JSON.stringify(selector)});
        control?.focus();
        return control !== null && document.activeElement === control;
      })()`),
    Boolean,
  );
  await app.click(selector);
  await settle(app);
  if (await app.evaluate<boolean>('document.activeElement === document.body')) lost.push(selector);
}

/**
 * Every screen waits for a dropped file from the first moment on, so the request that the first drop
 * answers has left before any script of this check can run. Its reply is still to be read, though,
 * and Tauri reads a JSON reply with `json`.
 */
const RECORD_FILE_REPLIES = `(() => {
  const original = Response.prototype.json;
  window.__fileReplies = [];
  Response.prototype.json = async function () {
    if (/plugin(?:%3A|:)files/.test(this.url)) {
      const reply = await this.clone().text();
      if (reply !== 'null') window.__fileReplies.push(reply);
    }
    return original.call(this);
  };
})()`;

const dropFile = (app: App, path: string) =>
  waitFor('the page to take a dropped file', () => app.send({ command: 'drop', path }), Boolean);

async function giveFile(app: App, { path, by, format }: MaterialFile): Promise<void> {
  if (by === 'drop') {
    await dropFile(app, path);
  } else {
    await app.send({ command: 'choose', path });
    await app.click('[data-action="choose-file"]');
  }
  await app.waitForValue(dataOf('document'), format);
  await app.waitForValue(dataOf('run'), 'ready');
}

async function pasteTranscript(app: App): Promise<void> {
  await app.click('[data-action="paste-transcript"]');
  await typeInto(app, 'transcript', TRANSCRIPT);
  await app.click('[data-action="use-transcript"]');
  await app.waitForValue(dataOf('document'), 'transcript');
}

/** The words, the bytes, the names and the folder of the material, in every file and table. */
function storedMaterial(): string[] {
  const middleOf = (path: string) => {
    const bytes = readFileSync(path);
    return bytes.subarray(bytes.length / 2, bytes.length / 2 + 24);
  };
  const traces: Record<string, string | Buffer> = {
    ...MARKERS,
    'a PDF header': '%PDF-',
    'a ZIP header': 'PK\x03\x04',
    'the folder': MATERIAL_FOLDER,
    ...Object.fromEntries(MATERIAL_FILES.map(({ name }) => [name, name])),
    ...Object.fromEntries(
      MATERIAL_FILES.map(({ name, path }) => [`bytes of ${name}`, middleOf(path)]),
    ),
  };
  const placesOf = (trace: string | Buffer) => placesWhere((data) => data.includes(trace));
  // Every install has the starter subjects, so a search that misses them would prove nothing.
  const known = STARTER_SUBJECTS[0]?.title.pl ?? '';
  return [
    ...(placesOf(known).length > 0 ? [] : ['the search does not even find a starter subject']),
    ...Object.entries(traces).flatMap(([what, trace]) =>
      placesOf(trace).map((place) => `${what} in ${place}`),
    ),
  ];
}

function checkNothingStored(when: string): void {
  checkAll(
    `no text, bytes, name or folder of the material are in the app data ${when}`,
    `${MATERIAL_FILES.length} files and a transcript, looked for in every file and table`,
    storedMaterial(),
  );
}

async function checkWithoutProvider(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await app.evaluate(RECORD_FILE_REPLIES);
  await openMap(app);
  await app.click('[data-action="go-intake"]');
  await app.waitForScreen('intake');
  const shown = await app.evaluate<object>(`({
    provider: ${dataOf('providerPlace')},
    primary: [...document.querySelectorAll('[data-no-provider] .primary')].map(({ dataset }) => dataset.action),
    alerts: ${ALERT_COUNT},
    gates: ${GATE_STATUSES},
    blocked: ${BLOCKED_ACTIONS},
  })`);
  check(
    'the drop zone opens the material studio from a map, and it is calm without a provider and offers one way on',
    isDeepStrictEqual(shown, {
      provider: 'none',
      primary: ['start-blank'],
      alerts: 0,
      gates: ['pending', 'pending', 'pending', 'pending'],
      blocked: INTAKE_ACTIONS,
    }),
    JSON.stringify(shown),
  );
  await photographStep(app, 'intake-no-provider');
}

/** A file is dropped on the map and on the calendar. The first one is the lecture that follows. */
async function checkFileIntake(app: App): Promise<void> {
  const picture = join(MATERIAL_FOLDER, 'tablica.png');
  writeFileSync(picture, '');
  await goTo(app, 'calendar');
  await dropFile(app, picture);
  await app.waitForScreen('intake');
  await app.waitForValue('window.__fileReplies.length', 1);
  await app.waitForValue(`${dataOf('refusal')} !== null`, true);
  const refusal = await app.evaluate<string>(dataOf('refusal'));
  await openMap(app);
  for (const file of MATERIAL_FILES) {
    const { format, name, by } = file;
    if (by === 'choose') await goTo(app, 'intake');
    const from = await app.evaluate<string>(SCREEN);
    const replies = await app.evaluate<number>('window.__fileReplies.length');
    await giveFile(app, file);
    await app.waitForValue('window.__fileReplies.length', replies + 1);
    const reply = JSON.parse(await app.evaluate<string>('window.__fileReplies.at(-1)'));
    if (by === 'drop') {
      const screen = await app.evaluate<string>(SCREEN);
      check(
        'a file dropped on another screen opens the material studio, and so does one it refuses',
        from === 'map' && screen === 'intake',
        `${name} on the ${from} opens ${screen}, a picture on the calendar is refused as ${refusal}`,
      );
    }
    const { pages, ...rest } = reply;
    const isTextOnly = pages.every((page: object) =>
      isDeepStrictEqual(Object.keys(page).sort(), ['number', 'text']),
    );
    const text = pages.map((page: { text: string }) => page.text).join('\n');
    check(
      `the text of a .${name.split('.').at(-1)} file arrives through ${by === 'drop' ? 'a drop' : 'the open dialog'}`,
      isDeepStrictEqual(rest, { name, format }) && isTextOnly && text.includes(MARKERS[format]),
      `${pages.length} pages with ${text.length} characters, and only the name of the file`,
    );
  }
  await pasteTranscript(app);
  const html = await app.evaluate<string>('document.documentElement.outerHTML');
  const replies = await app.evaluate<string>('window.__fileReplies.join()');
  checkAll(
    'no path and no bytes of a file reach the page, and a pasted transcript works too',
    `${html.length} characters of the page and ${replies.length} of the replies`,
    [homedir(), MATERIAL_FOLDER, '%PDF-', 'PK\x03\x04'].filter(
      (trace) => html.includes(trace) || replies.includes(trace),
    ),
  );
  checkNothingStored('after reading it');
}

const BY_HAND = {
  subject: {
    'title.pl': 'Prawo pracy',
    'title.en': 'Labour law',
    'description.pl': 'Umowy, urlopy i wypowiedzenia.',
    'description.en': 'Contracts, leave and notice.',
  },
  topic: {
    'title.pl': 'Urlop wypoczynkowy',
    'title.en': 'Annual leave',
    'summary.pl': 'Pracownik ma prawo do corocznego odpoczynku.',
    'summary.en': 'An employee has the right to rest every year.',
    'body.pl': 'Wymiar urlopu zależy od stażu pracy.',
    'body.en': 'The length of the leave depends on the years of work.',
  },
  flashcard: {
    'question.pl': 'Od czego zależy wymiar urlopu?',
    'question.en': 'What does the length of leave depend on?',
    'answer.pl': 'Od stażu pracy.',
    'answer.en': 'On the years of work.',
  },
};

async function checkByHand(app: App): Promise<void> {
  const lost: string[] = [];
  await press(app, '[data-no-provider] [data-action="start-blank"]', lost);
  await app.waitForValue(dataOf('item'), 'subject');
  await app.waitForValue(GATE_STATUSES, ['incomplete', 'not-required', 'passed', 'passed']);
  const isCalm = (await app.evaluate<number>(ALERT_COUNT)) === 0;
  await fillFields(app, BY_HAND.subject);
  await app.click('[data-open-topic^="topic-"]');
  await app.waitForValue(`${dataOf('item')}?.startsWith('topic-')`, true);
  await fillFields(app, BY_HAND.topic);
  await openTab(app, 'flashcards');
  await fillFields(app, BY_HAND.flashcard);
  await app.waitForValue(GATE_STATUSES, NO_EXERCISES);
  await app.waitForValue(dataOf('save'), 'saved');
  const passed = await app.evaluate<string>(`${dataOf('gatesPassed')} + ' ' + ${dataOf('ready')}`);
  const { subject, flashcards } = savedIntake()?.content ?? {};
  check(
    'one click opens manual mode, and a set written by hand without exercises passes 4 of 4 gates',
    isCalm && passed === '4 true' && subject?.exercises.length === 0 && flashcards?.length === 1,
    `${subject?.topics.length} topic, ${flashcards?.length} flashcard, ${subject?.exercises.length} exercises, ${passed}`,
  );
  await scrollToTop(app);
  await photographStep(app, 'intake-by-hand');

  await press(app, '[data-action="add-item"]', lost);
  await press(app, '[data-action="remove-item"]', lost);
  await press(app, '[data-action="undo-remove"]', lost);
  await press(app, '[data-action="remove-item"]', lost);
  await openTab(app, 'exercises');
  await press(app, '[data-action="add-item"]', lost);
  await app.waitForValue(GATE_STATUSES, ['incomplete', 'pending', 'passed', 'passed']);
  await press(app, '[data-action="add-parameter"]', lost);
  await press(app, '[data-action="remove-parameter"]', lost);
  await press(app, '[data-problem]', lost);
  await press(app, '[data-action="remove-item"]', lost);
  await press(app, '[data-action="start-blank"]', lost);
  await app.waitForValue(dataOf('question'), 'blank');
  await press(app, '[data-action="keep-set"]', lost);
  await app.waitForValue(GATE_STATUSES, NO_EXERCISES);
  checkAll(
    'the focus stays on the page after adding, removing, taking back and answering a question',
    'every control was pressed from the keyboard',
    lost,
  );
}

/** F and Z act on the map, so typing them there would show. */
async function checkTypingShortcuts(app: App): Promise<void> {
  for (const [tab, name] of [
    ['map', 'title.pl'],
    ['flashcards', 'question.pl'],
  ] as const) {
    await openTab(app, tab);
    const value = `document.querySelector('${inField(name)}').value`;
    const before = await app.evaluate<string>(value);
    await app.evaluate(`(() => {
      const field = document.querySelector('${inField(name)}');
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    })()`);
    for (const key of [KEYS.again, KEYS.good, KEYS.f, KEYS.z, KEYS.h, KEYS.space, KEYS.z]) {
      await app.send(key);
    }
    await app.waitForValue(value, `${before}13fzh z`);
    await app.waitForScreen('intake');
    await fillFields(app, { [name]: before });
  }

  await openMap(app);
  const points = "document.querySelectorAll('[data-map-node]').length";
  const total = await app.evaluate<number>(points);
  await app.evaluate(`document.body.insertAdjacentHTML('beforeend', \`
    <div id="guard">
      <input><textarea></textarea><select><option>1</option><option>2</option></select>
      <div contenteditable="true">x</div>
    </div>\`)`);
  await app.evaluate(
    `Object.assign(document.querySelector('#guard').style, { position: 'fixed', inset: 'auto 0 0 auto' })`,
  );
  const leaks: string[] = [];
  for (const field of ['input', 'textarea', 'select', '[contenteditable]']) {
    await app.evaluate(`document.querySelector('#guard ${field}').focus()`);
    await app.waitForValue(`document.activeElement.matches('#guard ${field}')`, true);
    for (const key of [KEYS.f, KEYS.z, DIGITS[2]]) await app.send(key);
    await settle(app);
    const screen = await app.evaluate<string>("document.querySelector('main').dataset.screen");
    const covered = await app.evaluate<number>(COVERED_COUNT);
    const isWhole = (await app.evaluate<number>(points)) === total;
    if (screen !== 'map' || covered > 0 || !isWhole) leaks.push(`${field}: ${screen}, ${covered}`);
  }
  await app.evaluate(`document.querySelector('#guard').remove()`);
  await app.send(KEYS.z);
  await app.waitForValue(`${COVERED_COUNT} > 0`, true);
  await app.send(KEYS.escape);
  await app.waitForValue(COVERED_COUNT, 0);
  await app.send(DIGITS[2]);
  await app.waitForScreen('calendar');
  checkAll(
    'typing F, Z and Command+2 in INPUT, TEXTAREA, SELECT and [contenteditable] triggers nothing',
    'and outside of them Z covers the map and Command+2 opens the calendar',
    leaks,
  );
}

/** As the provider view of the Tutor saves it, which its own run covers. */
function saveProvider(provider: string, model: string, baseUrl: string | null): void {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'));
  sqlite
    .prepare(
      'INSERT OR REPLACE INTO tutor_provider (id, provider, model, base_url) VALUES (1, ?, ?, ?)',
    )
    .run(provider, model, baseUrl);
  sqlite.close();
}

const NOTICE_TEXT = "document.querySelector('[data-notice]').innerText";

async function checkCloudNotice(
  app: App,
  mock: readonly MockRequest[],
  requests: readonly string[],
): Promise<void> {
  const sent = mock.length + requests.length;
  await goTo(app, 'intake');
  await giveFile(app, PDF);
  await choose(app, 'locale', 'pl');
  await app.waitForValue(dataOf('notice'), 'cloud');
  const text = await app.evaluate<string>(NOTICE_TEXT);
  await sleep(500);
  check(
    'a cloud provider is named before anything is sent to it',
    text.includes('OpenAI') &&
      text.includes('Nic nie wyślemy') &&
      mock.length + requests.length === sent,
    `${text.replace(/\s+/g, ' ')} | ${mock.length + requests.length - sent} requests`,
  );
}

/** Starts the notes, and agrees to replace a set when the app asks. */
async function prepareNotes(app: App, lost: string[] = []): Promise<void> {
  await press(app, '[data-action="prepare-notes"]', lost);
  if (savedIntake() !== null) {
    await app.waitForValue(dataOf('question'), 'notes');
    await press(app, '[data-action="replace-set"]', lost);
  }
}

async function checkExerciseNotes(app: App, mock: readonly MockRequest[]): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await goTo(app, 'intake');
  await giveFile(app, PDF);
  await app.waitForValue(dataOf('notice'), 'device');
  const notice = await app.evaluate<string>(NOTICE_TEXT);
  const early = mock.length;
  await prepareNotes(app);
  await app.waitForValue(dataOf('run'), 'finished');
  await app.waitForValue(GATE_STATUSES, ALL_PASSED);
  check(
    'a model on this computer is called that, and gets the text only after the button',
    notice.includes('na tym komputerze') && early === 0 && posted(mock).length === 1,
    notice,
  );
  await openTab(app, 'exercises');
  await app.waitForValue(dataOf('previewTask'), 'ready');
  const task = "document.querySelector('[data-preview-task]').innerText";
  const first = await app.evaluate<string>(task);
  await app.click('[data-action="new-numbers"]');
  await app.waitForValue(dataOf('previewVariant'), '2');
  const second = await app.evaluate<string>(task);
  check(
    'material with a formula gives an exercise that is worked out with other numbers each time',
    first !== second &&
      [first, second].every((text) => /Popyt spadł o \d+%, gdy cena wzrosła o \d+%/.test(text)),
    second.replace(/\s+/g, ' '),
  );
  await photographStep(app, 'intake-exercise');
}

async function checkCopied(app: App, mock: readonly MockRequest[]): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await goTo(app, 'intake');
  await pasteTranscript(app);
  const before = posted(mock).length;
  await prepareNotes(app);
  await app.waitForValue(dataOf('run'), 'finished');
  await app.waitForValue(GATE_STATUSES, ['blocked', 'not-required', 'passed', 'passed']);
  const asked = posted(mock).length - before;
  const blocked = await app.evaluate<string[]>(BLOCKED_ACTIONS);
  const alert = await app.evaluate<string>(
    `document.querySelector('[data-gate="1"] [role="alert"]').innerText`,
  );
  await scrollToTop(app);
  await photographStep(app, 'intake-copied');
  await app.click('[data-problem="copied"]');
  await app.waitForValue('document.activeElement.dataset.field', 'body.pl');
  await fillFields(app, { 'body.pl': REWRITTEN });
  await app.waitForValue(GATE_STATUSES, NO_EXERCISES);
  check(
    'a sentence that the model copies three times blocks the set until the student rewrites it',
    asked === 3 && isDeepStrictEqual(blocked, INTAKE_ACTIONS),
    `${asked} requests, ${alert.replace(/\s+/g, ' ')}`,
  );
  await app.waitForValue(dataOf('save'), 'saved');
}

async function checkDescriptiveNotes(
  app: App,
  exported: ExportFile,
  mock: readonly MockRequest[],
): Promise<void> {
  const lost: string[] = [];
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await goTo(app, 'intake');
  const from = posted(mock).length;
  await giveFile(app, LECTURE);
  let release = () => {};
  heldNotes = {
    startsWith: 'Rozdział B.',
    until: new Promise((resolve) => {
      release = resolve;
    }),
  };
  await prepareNotes(app, lost);
  await app.waitForValue(dataOf('progress'), `1/${LECTURE_PARTS}`);
  const status = await app.evaluate<string>(
    `[...document.querySelectorAll('[data-run] [role="status"]')].map((element) => element.innerText).join(' ').trim()`,
  );
  const bar = await app.evaluate<string>("document.querySelector('[data-progress]').ariaValueText");
  await scrollToTop(app);
  await photographStep(app, 'intake-distilling');
  await checkLayouts(app, exported, DISTILLING_VIEWS, ' while the model works');

  await applyLayout(app, WALKTHROUGH_LAYOUT);
  const kept = JSON.stringify(savedIntake());
  await press(app, '[data-action="cancel-notes"]', lost);
  await app.waitForValue(dataOf('stopped'), 'cancelled');
  check(
    'progress is told as a status, and Cancel stops the model without an error or a lost set',
    status.startsWith('Część 2 z 3') &&
      bar === 'Część 2 z 3' &&
      (await app.evaluate<number>(ALERT_COUNT)) === 0 &&
      JSON.stringify(savedIntake()) === kept,
    status,
  );
  await scrollToTop(app);
  await photographStep(app, 'intake-cancelled');
  heldNotes = null;
  release();
  await prepareNotes(app, lost);
  await app.waitForValue(dataOf('run'), 'finished');
  await app.waitForValue(GATE_STATUSES, NO_EXERCISES);
  const bodies = posted(mock).slice(from);
  const parts = bodies.map(({ body }) => materialOf(body).slice(0, 10)).join(', ');
  check(
    'another try asks only for the part that was cancelled and for the ones after it',
    parts === 'Rozdział A, Rozdział B, Rozdział B, Rozdział C',
    parts,
  );
  checkAll('the focus stays on the page while notes are made', 'start, cancel, try again', lost);

  const { content } = savedIntake() ?? {};
  const names = await app.evaluate<string[]>(TAB_NAMES);
  const labels: Partial<Record<Locale, string>> = {};
  for (const locale of LOCALES) {
    await choose(app, 'locale', locale);
    labels[locale] = await app.evaluate<string>(
      `document.querySelector('[data-gate="2"] h3').innerText.trim()`,
    );
  }
  await choose(app, 'locale', 'pl');
  check(
    'descriptive material gives a map, flashcards and terms, no exercises, and 4 of 4 gates',
    isDeepStrictEqual(names, [
      'Mapa myśli (5)',
      'Fiszki Q&A (3)',
      'Słownik (2)',
      'Zadania liczbowe (0 · opc.)',
    ]) &&
      content?.subject.exercises.length === 0 &&
      (await app.evaluate<string>(dataOf('gatesPassed'))) === '4' &&
      bodies.every(({ body }) => !body.includes('exercises')),
    names.join(', '),
  );
  check(
    'without exercises the second gate is not required, in both languages',
    isDeepStrictEqual(labels, OPTIONAL_GATE),
    Object.values(labels).join(' | '),
  );
  await scrollToTop(app);
  await photographStep(app, 'intake-ready');
  checkNothingStored('after making notes of it');
}

const EMAIL = 'anna.nowak@example.com';
/** A change that the restart has to keep. */
const EDITED_ANSWER = 'Do 25. dnia następnego miesiąca, razem z zapłatą.';

async function checkBlockers(app: App, setPath: string): Promise<void> {
  const readGates = () =>
    app.evaluate<{ status: string; heading: string; alert: string | null; codes: string[] }[]>(
      `[...document.querySelectorAll('[data-gate]')].map((gate) => ({
        status: gate.dataset.gateStatus,
        heading: gate.innerText.replace(/\\s+/g, ' ').slice(0, 40),
        alert: gate.querySelector('[role="alert"]')?.innerText.replace(/\\s+/g, ' ') ?? null,
        codes: [...gate.querySelectorAll('[role="alert"] [data-problem]')].map(({ dataset }) => dataset.problem),
      }))`,
    );
  await openTab(app, 'map');
  await app.click('[data-open-topic="vat"]');
  await app.waitForValue(dataOf('item'), 'vat');
  const note = await app.evaluate<string>(
    `document.querySelector('${inField('sourceRef.note')}').value`,
  );
  await fillFields(app, { 'sourceRef.note': 'Slajd 3 z wykładu' });
  await openTab(app, 'flashcards');
  const answer = VAT_NOTES.flashcards[0]?.answer.pl ?? '';
  await fillFields(app, { 'answer.pl': `${answer} Pytania: ${EMAIL}` });
  await app.waitForValue(GATE_STATUSES, ['blocked', 'not-required', 'blocked', 'passed']);
  const gates = await readGates();
  const blocked = await app.evaluate<string[]>(BLOCKED_ACTIONS);
  for (const action of INTAKE_ACTIONS) await app.click(`[data-action="${action}"]`);
  await settle(app);
  await sleep(300);
  const after = await app.evaluate<string[]>(
    `[${dataOf('applying')}, ${dataOf('exporting')}, ${dataOf('delivery')}]`,
  );
  await scrollToTop(app);
  await photographStep(app, 'intake-blocked');
  check(
    'an email address and a slide as the source raise alerts that do not repeat the address',
    gates.every(({ status, heading, alert }) =>
      status === 'blocked' ? heading.startsWith('◆') && alert !== null : alert === null,
    ) &&
      isDeepStrictEqual(gates[0]?.codes, ['bad-source']) &&
      isDeepStrictEqual(gates[2]?.codes, ['email']) &&
      !gates.some(({ alert }) => alert?.includes(EMAIL)),
    gates.flatMap(({ alert }) => alert ?? []).join(' | '),
  );
  check(
    'studying, the export and the PR are blocked, and pressing them does nothing',
    isDeepStrictEqual(blocked, INTAKE_ACTIONS) &&
      isDeepStrictEqual(after, ['idle', 'idle', 'idle']) &&
      !existsSync(setPath) &&
      query(TABLES.studySubjects).length === 0,
    `${blocked.join(', ')}: ${after.join(', ')}, no file and no subject`,
  );

  await app.click('[data-problem="email"]');
  await app.waitForValue('document.activeElement.dataset.field', 'answer.pl');
  await fillFields(app, { 'answer.pl': EDITED_ANSWER });
  await app.click('[data-problem="bad-source"]');
  await app.waitForValue('document.activeElement.dataset.field', 'sourceRef.note');
  await fillFields(app, { 'sourceRef.note': note });
  await app.waitForValue(GATE_STATUSES, NO_EXERCISES);
  const cleared = await app.evaluate<string[]>(BLOCKED_ACTIONS);
  check(
    'each problem opens its field, and correcting both opens all three actions',
    cleared.length === 0 && (await app.evaluate<number>(ALERT_COUNT)) === 0,
    `${cleared.length} actions blocked, no alerts`,
  );
  await app.waitForValue(dataOf('save'), 'saved');
}

async function checkDraftAfterRestart(app: App, saved: unknown): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await goTo(app, 'intake');
  await app.waitForValue(GATE_STATUSES, NO_EXERCISES);
  await openTab(app, 'flashcards');
  const answer = await app.evaluate<string>(
    `document.querySelector('${inField('answer.pl')}').value`,
  );
  check(
    'the study set in progress is back after a restart, with the last change and its gates',
    answer === EDITED_ANSWER && isDeepStrictEqual(savedIntake(), saved),
    `"${answer}", ${NO_EXERCISES.join(', ')}`,
  );
}

const flashcardRows = () => query(TABLES.flashcards);
const flashcardProgress = () =>
  query(TABLES.progress).filter(({ card_id }) => String(card_id).startsWith('flashcard:'));

async function checkApplied(app: App): Promise<void> {
  const startedAt = Date.now();
  await app.click('[data-action="apply-set"]');
  await app.waitForValue(dataOf('applying'), 'done');
  await scrollToTop(app);
  await photographStep(app, 'intake-applied');
  const database = readDatabase();
  const [row] = database.studySubjects;
  const { content } = savedIntake() ?? {};
  const { appliedAt, ...stored } = row === undefined ? { appliedAt: 0 } : toStudySet(row, database);
  check(
    'Study locally saves the whole set in the tables of the study sets',
    database.studySubjects.length === 1 &&
      Number(appliedAt) >= startedAt &&
      isDeepStrictEqual(stored, content),
    `${database.studyTopics.length} topics, ${database.studyTerms.length} terms, ${database.flashcards.length} flashcards, ${database.studyExercises.length} exercises`,
  );

  await app.click('[data-action="open-applied-map"]');
  await app.waitForScreen('map');
  await app.waitForValue(MAP_READY, 'ready');
  await setOutline(app, true);
  const tree = await app.evaluate<string[]>(
    `[...document.querySelectorAll('[role="treeitem"]')].map((item) => item.ariaLevel + ' ' + item.dataset.nodeId)`,
  );
  const points = await app.evaluate<number>("document.querySelectorAll('[data-map-node]').length");
  check(
    'the applied subject is on the map at once, as a tree',
    isDeepStrictEqual(tree, [
      '1 root',
      '2 vat',
      ...['vat-return', 'vat-exemption', 'vat-audit-b', 'vat-audit-c'].map((id) => `3 ${id}`),
    ]) && points === tree.length,
    `${tree.join(', ')}, ${points} points`,
  );
  await photographStep(app, 'intake-map');
  checkNothingStored('after studying it');
}

/** Studies the first flashcard and returns the id of its card. */
async function checkFlashcardReview(app: App): Promise<string> {
  const startedAt = Date.now();
  await goTo(app, 'review');
  const [first] = flashcardRows();
  const cardId = `flashcard:${first?.id}`;
  await app.waitForValue(CARD_ID, cardId);
  const front = await app.evaluate<string>(CARD_TEXT);
  await photographStep(app, 'flashcard-question');
  await app.send(KEYS.space);
  await app.waitForValue(RATINGS_SHOWN, true);
  const back = await app.evaluate<string>(CARD_TEXT);
  await photographStep(app, 'flashcard-answer');
  await app.send(KEYS.good);
  await app.waitForValue(`${CARD_ID} !== '${cardId}'`, true);
  const [progress, ...others] = flashcardProgress();
  const [question, answer] = [String(first?.question_pl), String(first?.answer_pl)];
  check(
    'a flashcard asks, shows its answer only on request and is rated',
    front.includes(question) && !front.includes(answer) && back.includes(answer),
    `${question} ${answer}`,
  );
  check(
    'the rating of a flashcard is saved under its own card id',
    others.length === 0 &&
      progress?.card_id === cardId &&
      progress.subject_id === first?.subject_id &&
      progress.review_count === 1 &&
      Number(progress.fsrs_reviewed_at) >= startedAt,
    JSON.stringify(progress),
  );
  return cardId;
}

async function checkSetFile(app: App, path: string): Promise<ExportFile> {
  await goTo(app, 'intake');
  await app.click('[data-action="export-set"]');
  await app.waitForValue(dataOf('exporting'), 'saved');
  const file: ExportFile = readJson(path);
  const { studySets, schemaVersion, settings, tutor, kbDrafts } = file;
  const others = [file.subjects, file.progress, file.attempts, file.organizer.entries, kbDrafts];
  check(
    'Export JSON saves one file with this set and nothing else of the student',
    schemaVersion === EXPORT_VERSION &&
      studySets.length === 1 &&
      isDeepStrictEqual(
        { ...studySets[0], appliedAt: 0 },
        { ...savedIntake()?.content, appliedAt: 0 },
      ) &&
      [...others, tutor.threads].every((list) => list.length === 0) &&
      tutor.provider === null &&
      Object.keys(settings).length === 0,
    `${studySets.length} study set, ${readFileSync(path).length} bytes`,
  );
  return file;
}

async function importFile(app: App, name: string, file: ExportFile): Promise<void> {
  await goTo(app, 'data');
  await chooseFile(app, name, JSON.stringify(file));
  await app.waitForValue(IMPORT_STATE, 'ready');
  await app.click('[data-action="confirm-import"]');
  await app.waitForValue(IMPORT_STATE, 'done');
}

async function checkSetOfFriend(app: App, file: ExportFile): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  const isNew = flashcardRows().length === 0 && savedIntake() === null;
  await importFile(app, 'mindmap-vat.json', file);
  const database = readDatabase();
  const sets = database.studySubjects.map((row) => toStudySet(row, database));
  const [subject] = database.studySubjects;
  await openSubject(app, String(subject?.id));
  await goTo(app, 'review');
  const [first] = flashcardRows();
  await app.waitForValue(CARD_ID, `flashcard:${first?.id}`);
  check(
    'the file brings the set and its flashcards to a new install through the Data screen',
    isNew && isDeepStrictEqual(sets, file.studySets),
    `${database.flashcards.length} flashcards, the first in the review is "${first?.question_pl}"`,
  );
  await photographStep(app, 'flashcard-of-a-friend');
}

/** No starter title has a Polish letter, so copies of the set bring some. */
const NAMED_SUBJECTS = [
  { id: 'quality', title: { pl: 'Zarządzanie jakością', en: 'Quality management' } },
  { id: 'radio', title: { pl: 'Łączność radiowa', en: 'Radio communication' } },
] as const;
const FILTER_QUERIES = [
  ['zarzadzanie jakoscia', 'quality'],
  ['lacznosc', 'radio'],
  ['ŁĄCZNOŚĆ', 'radio'],
  ['mikroekonomią', 'microeconomics'],
  ['Statystyką', 'statistics'],
  ['quality', 'quality'],
  ['Radio comm', 'radio'],
  ['  jakosc  zarz ', 'quality'],
] as const;
const SUBJECT_KEYS = `[...document.querySelectorAll('${FIRST_SUBJECT}')]
  .map((row) => [row.dataset.subjectId, row.getAttribute('aria-keyshortcuts')])`;

/** Runs in Polish on an install with the set of a friend. */
async function checkSubjectFilter(app: App, file: ExportFile): Promise<void> {
  const [set] = file.studySets as { subject: object }[];
  const copies = NAMED_SUBJECTS.map((named) => ({
    ...set,
    subject: { ...set?.subject, ...named },
  }));
  await importFile(app, 'mindmap-names.json', { ...file, studySets: copies });
  await openMap(app, 'statistics');
  const rows = await app.evaluate<[string, string | null][]>(SUBJECT_KEYS);
  const ids = rows.map(([id]) => id);

  await app.evaluate(`${FILTER_FIELD}.focus()`);
  const typed: string[] = [];
  for (const key of [
    { command: 'key', text: 's', code: 1 },
    { command: 'key', text: 't', code: 17 },
    { command: 'key', text: 'a', code: 0 },
  ]) {
    await app.send(key);
    typed.push(key.text);
    await app.waitForValue(`${FILTER_FIELD}.value`, typed.join(''));
  }
  const narrowed = await app.evaluate<string[]>(SUBJECT_IDS);
  check(
    'typing into the filter of the sidebar leaves the subjects with that name',
    ids.length === 5 && isDeepStrictEqual(narrowed, ['statistics']),
    `"${typed.join('')}" leaves ${narrowed.join(', ')} of ${ids.join(', ')}`,
  );

  const misses: string[] = [];
  const locale = await app.evaluate<string>('document.documentElement.lang');
  for (const [text, id] of FILTER_QUERIES) {
    await typeInto(app, 'filter-subjects', text);
    await settle(app);
    const found = await app.evaluate<[string, string | null][]>(SUBJECT_KEYS);
    const expected = rows.filter(([subjectId]) => subjectId === id);
    if (!isDeepStrictEqual(found, expected)) misses.push(`"${text}": ${JSON.stringify(found)}`);
  }
  checkAll(
    'the filter ignores case and Polish accents on both sides, knows English titles in Polish and keeps the key of a row',
    `${FILTER_QUERIES.map(([text, id]) => `"${text.trim()}" ${id}`).join(', ')}, all in ${locale}`,
    locale === 'pl' ? misses : [`the app speaks ${locale}`, ...misses],
  );

  await typeInto(app, 'filter-subjects', 'zarzadzanie');
  await photographStep(app, 'subject-filter');
  const position = ids.indexOf('quality') + 3;
  const digit = DIGITS[position as keyof typeof DIGITS];
  const title = await app.evaluate<string>(`document.querySelector('${FIRST_SUBJECT}').title`);
  await app.evaluate('document.activeElement.blur()');
  await app.send(digit);
  await app.waitForValue(ACTIVE_ROWS, ['quality']);
  check(
    'a filtered row still opens with the Command digit that it names',
    title.includes(`⌘${position}`),
    `"${title}", the ${position - 2}. of ${ids.length} subjects`,
  );

  await checkFilterKeys(app);
  await checkFilterHint(app);
  await checkFilterClearing(app, ids);
}

/** Z, F and Command with a digit act on the map and the sidebar, so typing them here would show. */
async function checkFilterKeys(app: App): Promise<void> {
  await openMap(app, 'statistics');
  const state = `({
    screen: ${SCREEN},
    title: document.querySelector('h1').innerText,
    points: document.querySelectorAll('[data-map-node]').length,
    covered: ${COVERED_COUNT},
  })`;
  const read = async () => ({
    ...(await app.evaluate<object>(state)),
    reviews: query(REVIEW_COUNT)[0]?.total ?? null,
  });
  const before = await read();
  await app.evaluate(`${FILTER_FIELD}.focus()`);
  for (const key of [KEYS.z, KEYS.f, KEYS.h, KEYS.space, KEYS.good]) await app.send(key);
  await app.waitForValue(`${FILTER_FIELD}.value`, 'zfh 3');
  for (const digit of [2, 3] as const) await pressAndSettle(app, DIGITS[digit]);
  const after = await read();
  const text = await app.evaluate<string>(`${FILTER_FIELD}.value`);
  check(
    'keys typed into the filter are only text, and Command with a digit does nothing there',
    isDeepStrictEqual(after, before) && text === 'zfh 3',
    `"${text}", ${JSON.stringify(after)}`,
  );
  await clearFilter(app);
}

/** A live region that arrives together with its text is not read out. */
async function checkFilterHint(app: App): Promise<void> {
  await app.evaluate(`window.__regions = [...document.querySelectorAll('[role="status"]')]
    .map((region) => ({ region, height: region.getBoundingClientRect().height }))`);
  const before = await app.evaluate<string>(FILTER_HINT);
  await typeInto(app, 'filter-subjects', 'xyz');
  await app.waitForValue(`${FILTER_HINT} !== ''`, true);
  const shown = await app.evaluate<{ text: string; height: number | null; rows: number }>(`(() => {
    const hint = document.querySelector('[data-filter-empty]');
    const region = hint.closest('[role="status"]');
    return {
      text: hint.innerText.trim(),
      height: window.__regions.find((old) => old.region === region)?.height ?? null,
      rows: ${SUBJECT_IDS}.length,
    };
  })()`);
  check(
    'a filter without a match says so in a live region that was there before and took no space',
    before === '' && shown.rows === 0 && shown.height === 0,
    `"${shown.text}", the region was ${shown.height === null ? 'missing' : `${shown.height}px high`}`,
  );
  await photographStep(app, 'subject-filter-empty');
}

async function checkFilterClearing(app: App, ids: readonly string[]): Promise<void> {
  const problems: string[] = [];
  const state = `({
    screen: ${SCREEN},
    text: ${FILTER_FIELD}.value,
    rows: ${SUBJECT_IDS},
    hint: ${FILTER_HINT},
    clear: document.querySelector('${CLEAR_FILTER}') !== null,
    isTyping: document.activeElement === ${FILTER_FIELD},
  })`;
  const cleared = { screen: 'map', text: '', rows: ids, hint: '', clear: false, isTyping: true };
  let size: number[] = [];
  for (const [how, clear] of [
    ['a click', () => clickAt(app, CLEAR_FILTER)],
    [
      'Enter',
      async () => {
        await app.evaluate(`document.querySelector('${CLEAR_FILTER}').focus()`);
        await app.send(KEYS.enter);
      },
    ],
    [
      'Escape',
      async () => {
        await app.evaluate(`${FILTER_FIELD}.focus()`);
        await app.send(KEYS.escape);
      },
    ],
    // The field is empty by now, and the map below it stays all the same.
    ['a second Escape', () => app.send(KEYS.escape)],
  ] as const) {
    if (how !== 'a second Escape') {
      await typeInto(app, 'filter-subjects', 'xyz');
      await app.waitForValue(`${FILTER_HINT} !== ''`, true);
      await settle(app);
      size = await app.evaluate<number[]>(`(() => {
        const { width, height } = document.querySelector('${CLEAR_FILTER}').getBoundingClientRect();
        return [width, height];
      })()`);
      if (size.some((side) => side < 43.99)) problems.push(`the button is ${size.join('x')}`);
    }
    await clear();
    await sleep(150);
    await settle(app);
    const shown = await app.evaluate<object>(state);
    if (!isDeepStrictEqual(shown, cleared)) problems.push(`${how}: ${JSON.stringify(shown)}`);
  }
  checkAll(
    'the clear button and Escape empty the filter, bring every subject back and leave the focus in the field',
    `a button of ${size.map(Math.round).join('x')} with a click and Enter, Escape, and the map stays`,
    problems,
  );
}

async function checkIntakeAfterRestart(app: App, saved: Database, cardId: string): Promise<void> {
  const subjectId = String(saved.studySubjects[0]?.id);
  await openSubject(app, subjectId);
  await app.waitForValue(MAP_READY, 'ready');
  await goTo(app, 'review');
  const next = `flashcard:${saved.flashcards[1]?.id}`;
  await app.waitForValue(CARD_ID, next);
  check(
    'the applied set and the rating of its flashcard survive a restart',
    isDeepStrictEqual(readDatabase(), saved) && flashcardProgress()[0]?.card_id === cardId,
    `${cardId} is kept, ${next} comes next`,
  );
}

/** Each opens a state of the studio again in every layout. */
const inEditor = (tab: string, open?: (app: App) => Promise<unknown>): View => ({
  name: `intake-${tab}`,
  open: async (app) => {
    await goTo(app, 'intake');
    await openTab(app, tab);
    await open?.(app);
  },
});
const scrollTo = (app: App, selector: string, block: 'start' | 'end' | 'nearest') =>
  app.evaluate(`document.querySelector('${selector}').scrollIntoView({ block: '${block}' })`);

const NO_PROVIDER_VIEWS: readonly View[] = [{ name: 'intake-no-provider', open: openIntake }];
const CLOUD_VIEWS: readonly View[] = [{ name: 'intake-cloud-notice', open: openIntake }];
const DISTILLING_VIEWS: readonly View[] = [
  {
    name: 'intake-distilling',
    open: async (app) => {
      await openIntake(app);
      await app.waitForValue(dataOf('run'), 'distilling');
    },
  },
];
const EDITOR_VIEWS: readonly View[] = [
  inEditor('map', async (app) => {
    // The last view of the layout before this one left an address there.
    await openTab(app, 'flashcards');
    await fillFields(app, { 'answer.pl': ELASTICITY_NOTES.flashcards[0]?.answer.pl ?? '' });
    await openTab(app, 'map');
    await app.click('[data-open-topic="elasticity"]');
    await scrollToTop(app);
  }),
  inEditor('flashcards', (app) => scrollTo(app, '[data-editor]', 'start')),
  inEditor('glossary', (app) => scrollTo(app, '[data-editor]', 'start')),
  inEditor('exercises', async (app) => {
    await app.waitForValue(dataOf('previewTask'), 'ready');
    await scrollTo(app, '[data-preview-task]', 'end');
  }),
  {
    name: 'intake-blocked',
    open: async (app) => {
      await goTo(app, 'intake');
      await openTab(app, 'flashcards');
      await fillFields(app, { 'answer.pl': `Pytania: ${EMAIL}` });
      await app.waitForValue(`${GATE_STATUSES}[2]`, 'blocked');
      await scrollToTop(app);
    },
  },
];

const FLASHCARD_VIEWS: readonly View[] = [
  {
    name: 'review-flashcard',
    open: async (app) => {
      await openSubject(app, String(query(TABLES.studySubjects)[0]?.id));
      await goTo(app, 'review');
      await app.waitForValue(`${CARD_ID}?.startsWith('flashcard:')`, true);
    },
  },
  {
    name: 'review-flashcard-answer',
    open: async (app) => {
      await app.click('[data-action="reveal"]');
      await app.waitForValue(RATINGS_SHOWN, true);
    },
  },
];

interface FakeGithub {
  readonly pullRequests: readonly { readonly number: number; readonly head: string }[];
  newCommits(fork: string, branch: string): { readonly files: Record<string, string> }[];
  everything(): string;
  intercept: (request: { readonly url: string }) => { readonly body: string } | undefined;
  serve(): Promise<{ readonly url: string; close(): Promise<void> }>;
}
interface FakeGithubModule {
  readonly FakeGithub: new (options: {
    readonly files: Record<string, string>;
    readonly token: string;
  }) => FakeGithub;
}

const GITHUB_PORT = 47813;
const GITHUB_ACCOUNT = 'github';
const MOCK_CLIENT_ID = 'Ov23liMadeUpForVerify';
const USER_CODE = 'WDJB-MJHT';
const SIGN_IN_PAGE = 'https://github.com/login/device';

interface GithubTraffic {
  readonly method: string;
  readonly url: string;
}

interface MockGithub {
  readonly github: FakeGithub;
  readonly traffic: GithubTraffic[];
  isApproved: boolean;
  close(): Promise<void>;
}

async function startMockGithub(token: string): Promise<MockGithub> {
  const files = Object.fromEntries(
    readdirSync(STARTER_KB, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path.replace(STARTER_KB, 'subjects'), readFileSync(path, 'utf8')]),
  );
  const { module } = await runnerImport<FakeGithubModule>(
    join(PROJECT, 'src/testing/fake-github.ts'),
    { configFile: false, logLevel: 'error' },
  );
  const github = new module.FakeGithub({ files, token });
  const traffic: GithubTraffic[] = [];
  const mock: MockGithub = { github, traffic, isApproved: false, close: async () => {} };
  github.intercept = ({ url }) => {
    if (url === '/login/device/code') {
      return {
        body: JSON.stringify({
          device_code: 'd3v1ceMadeUpForVerify',
          user_code: USER_CODE,
          verification_uri: SIGN_IN_PAGE,
          expires_in: 900,
          interval: 1,
        }),
      };
    }
    if (url !== '/login/oauth/access_token') return undefined;
    return {
      body: JSON.stringify(
        mock.isApproved
          ? { access_token: token, token_type: 'bearer', scope: 'public_repo' }
          : { error: 'authorization_pending' },
      ),
    };
  };
  const upstream = await github.serve();
  const relay = createHttpServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'content-type');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    let sent = '';
    for await (const chunk of request.setEncoding('utf8')) sent += chunk;
    const { method, url, headers, body } = JSON.parse(sent);
    traffic.push({ method, url });
    const { pathname, search } = new URL(url);
    const answer = await fetch(upstream.url + pathname + search, {
      method,
      headers,
      ...(method === 'GET' ? {} : { body }),
    });
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ status: answer.status, body: await answer.text() }));
  });
  await new Promise<void>((resolve, reject) => {
    relay.once('error', reject);
    relay.listen(GITHUB_PORT, '127.0.0.1', resolve);
  });
  mock.close = async () => {
    relay.closeAllConnections();
    relay.close();
    await upstream.close();
  };
  return mock;
}

const DIVERT_GITHUB = `(() => {
  const original = window.fetch;
  const replies = new Map();
  const reply = (body, type) =>
    new Response(body, { headers: { 'Tauri-Response': 'ok', 'Content-Type': type } });
  const json = (value) => reply(JSON.stringify(value), 'application/json');
  window.fetch = async (input, init) => {
    const [, command] = /plugin(?:%3A|:)http(?:%7C|\\|)(\\w+)$/.exec(String(input)) ?? [];
    if (command === undefined) return original(input, init);
    if (command === 'fetch') {
      const config = JSON.parse(decodeURIComponent(new Headers(init.headers).get('client-config')));
      const rid = replies.size + 1;
      replies.set(rid, {
        url: config.url,
        chunks: [],
        answer: original('http://127.0.0.1:${GITHUB_PORT}/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: config.method,
            url: config.url,
            headers: config.headers,
            body: new TextDecoder().decode(init.body),
          }),
        }).then((response) => response.json()),
      });
      return json(rid);
    }
    const { rid } = JSON.parse(init.body);
    const request = replies.get(rid);
    if (command === 'fetch_send') {
      const { status, body } = await request.answer;
      request.chunks = [new Uint8Array([...new TextEncoder().encode(body), 0]), new Uint8Array([1])];
      return json({ status, statusText: '', url: request.url, headers: [['content-type', 'application/json']], rid });
    }
    if (command === 'fetch_read_body') return reply(request.chunks.shift(), 'application/octet-stream');
    return json(null);
  };
})()`;

async function openConfirmation(app: App): Promise<void> {
  await app.waitForValue(dataOf('obstacle'), 'none');
  await app.click('[data-action="open-pull-request"]:not([aria-disabled="true"])');
  await app.waitForValue(dataOf('delivery'), 'confirming');
}

async function checkPullRequest(
  app: App,
  mock: MockGithub,
  token: string,
  exportPath: string,
): Promise<void> {
  const lost: string[] = [];
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await app.evaluate(DIVERT_GITHUB);
  await goTo(app, 'intake');
  await app.waitForValue(dataOf('account'), 'signed-out');
  await openConfirmation(app);
  const note = await app.evaluate<string>("document.querySelector('[data-delivery]').innerText");
  check(
    'before anything is sent the app says that the PR is public, its license, and that flashcards stay',
    note.includes('PR jest publiczny') &&
      note.includes('CC BY-SA 4.0') &&
      note.includes('Fiszki Q&A zostają na tym komputerze') &&
      mock.traffic.length === 0,
    `${note.replace(/\s+/g, ' ')} | ${mock.traffic.length} requests`,
  );
  await scrollToTop(app);
  await photographStep(app, 'intake-public-note');
  await press(app, '[data-action="send-publicly"]', lost);
  await app.waitForValue(dataOf('delivery'), 'waiting-for-approval');
  const code = await app.evaluate<string>("document.querySelector('[data-user-code]').innerText");
  const clipboard = spawnSync('/usr/bin/pbpaste').stdout;
  let copied = '';
  try {
    await clickAt(app, '[data-action="copy-code"]');
    await app.waitForValue(dataOf('copy'), 'copied');
    copied = spawnSync('/usr/bin/pbpaste', { encoding: 'utf8' }).stdout;
  } finally {
    spawnSync('/usr/bin/pbcopy', { input: clipboard });
  }
  check(
    'the device code is in view and Copy puts it on the clipboard',
    code === USER_CODE &&
      copied === USER_CODE &&
      (await isInView(app, '[data-user-code]')) &&
      !isInKeychain(GITHUB_ACCOUNT),
    `${code}, no token in the keychain yet`,
  );
  await scrollToTop(app);
  await photographStep(app, 'intake-device-code');
  await checkLink(app, SIGN_IN_PAGE);

  mock.isApproved = true;
  await app.waitForValue(dataOf('delivery'), 'sent');
  await app.waitForValue(dataOf('account'), 'signed-in');
  const link = await app.evaluate<string>("document.querySelector('[data-pull-request]').href");
  const [request, ...others] = mock.github.pullRequests;
  const [fork = '', branch = ''] = request?.head.split(':') ?? [];
  const files = mock.github.newCommits(`${fork}/mindmap-kb`, branch)[0]?.files ?? {};
  const { subject, flashcards } = savedIntake()?.content ?? {};
  const topics: { id: string }[] = subject?.topics ?? [];
  const expected = ['glossary', 'subject', ...topics.map(({ id }) => `topics/${id}`)].map(
    (name) => `subjects/${subject?.id}/${name}.json`,
  );
  check(
    'the approved sign-in opens one pull request with the new subject and shows its number',
    others.length === 0 &&
      link === `https://github.com/olortano/mindmap-kb/pull/${request?.number}` &&
      (await app.evaluate<string>(dataOf('pullRequest'))) === String(request?.number) &&
      isDeepStrictEqual(Object.keys(files).sort(), expected.sort()) &&
      (await isInView(app, '[data-pull-request]')),
    `${link}, ${Object.keys(files).length} files, in view at 1440x900`,
  );
  await scrollToTop(app);
  await photographStep(app, 'intake-pull-request');
  const everything = mock.github.everything();
  const texts: string[] = flashcards.flatMap(
    ({ question, answer }: { question: LocalizedText; answer: LocalizedText }) =>
      [question.pl, question.en, answer.pl, answer.en].flatMap((text) => text.split('\n\n')),
  );
  checkAll(
    'nothing that GitHub got holds a flashcard',
    `${texts.length} questions and answers`,
    [...texts, 'flashcard'].filter((text) => everything.includes(text)),
  );
  await checkLink(app, link);

  await exportTo(app, exportPath);
  const leaks = [
    ...placesWithKey(token),
    ...(holdsKey(readFileSync(exportPath, 'utf8'), token) ? ['the export'] : []),
    ...(holdsKey(everything, token) ? ['the pull request'] : []),
    ...(holdsKey(app.stderr, token) ? ['the log'] : []),
    ...(holdsKey(await app.evaluate<string>('window.__pageErrors.join()'), token)
      ? ['the console']
      : []),
  ];
  check(
    'the GitHub token is in the keychain and nowhere else',
    isInKeychain(GITHUB_ACCOUNT) && leaks.length === 0,
    leaks.length > 0
      ? `found in ${leaks.join(', ')}`
      : 'no piece in any app file, SQLite table, the export, the pull request, the log or the console',
  );

  await goTo(app, 'intake');
  await app.waitForValue(dataOf('account'), 'signed-in');
  await press(app, '[data-action="disconnect-github"]', lost);
  await app.waitForValue(dataOf('account'), 'signed-out');
  check(
    'Disconnect removes the token from the keychain',
    !isInKeychain(GITHUB_ACCOUNT),
    `no entry for ${GITHUB_ACCOUNT}`,
  );
  await settle(app);
  if (await app.evaluate<boolean>('document.activeElement === document.body')) {
    lost.push('after Disconnect');
  }
  checkAll('the focus stays on the page around GitHub', 'send and disconnect', lost);
}

const isInView = (app: App, selector: string) =>
  app.evaluate<boolean>(`(() => {
    const { top, bottom } = document.querySelector('${selector}').getBoundingClientRect();
    return document.querySelector('main').scrollTop === 0 && top >= 0 && bottom <= innerHeight;
  })()`);

async function checkLink(app: App, address: string): Promise<void> {
  const before = await app.evaluate<number>('window.__pageErrors.length');
  await app.click(`a[href="${address}"]`);
  const [error = ''] = await waitFor(
    'the reply of the opener',
    () => app.evaluate<string[]>(`window.__pageErrors.slice(${before})`),
    (errors) => errors.length > 0,
  );
  check(
    `the link to ${new URL(address).pathname} may open in the browser`,
    error.includes('Operation not permitted') && !error.includes('Not allowed'),
    error,
  );
  await app.evaluate(`window.__pageErrors.splice(${before})`);
}

/** The sign-in of the second view goes on until the first view of the next layout cancels it. */
const DELIVERY_VIEWS: readonly View[] = [
  {
    name: 'intake-applied',
    open: async (app) => {
      await goTo(app, 'intake');
      if ((await app.evaluate<string>(dataOf('delivery'))) === 'waiting-for-approval') {
        await app.click('[data-action="cancel-delivery"]');
      }
      await app.click('[data-action="apply-set"]');
      await app.waitForValue(dataOf('applying'), 'done');
      await scrollToTop(app);
    },
  },
  {
    name: 'intake-device-code',
    open: async (app) => {
      await goTo(app, GROUND);
      await goTo(app, 'intake');
      await openConfirmation(app);
      await app.click('[data-action="send-publicly"]');
      await app.waitForValue(dataOf('delivery'), 'waiting-for-approval');
      await scrollToTop(app);
    },
  },
];

async function checkIntake(
  exported: ExportFile,
  mock: MockRequest[],
  requests: readonly string[],
): Promise<void> {
  const trapped = requests.length;
  mock.splice(0);
  writeMaterials();
  rmSync(APP_DATA, { recursive: true });
  await runApp('studio without a provider', null, async (app) => {
    await checkLayouts(app, exported, NO_PROVIDER_VIEWS, ' in the studio without a provider');
    await checkWithoutProvider(app);
    await checkFileIntake(app);
    await checkByHand(app);
    await checkTypingShortcuts(app);
  });

  saveProvider('openai', 'gpt-5-mini', null);
  await runApp('studio with a cloud provider', null, async (app) => {
    await checkCloudNotice(app, mock, requests);
    await checkLayouts(app, exported, CLOUD_VIEWS, ' beside the notice about the cloud');
  });
  check(
    'the studio sent nothing until notes were asked for',
    mock.length === 0 && requests.length === trapped,
    `${mock.length} at the mock, ${requests.length - trapped} at the trap`,
  );

  saveProvider('custom', 'mock-notes', `${MOCK_ORIGIN}/v1`);
  const setPath = join(ARTIFACTS, 'export-study-set.json');
  await runApp('studio with a mock model', setPath, async (app) => {
    await checkExerciseNotes(app, mock);
    await checkLayouts(app, exported, EDITOR_VIEWS, ' in the editor of a study set');
    await checkCopied(app, mock);
    await checkDescriptiveNotes(app, exported, mock);
    await checkBlockers(app, setPath);
    await checkLinesForAi(app, mock);
  });
  checkMockTraffic('the studio', mock, requests.slice(trapped));
  const modelRequests = mock.length;

  const draft = savedIntake();
  const token = madeUpKey();
  const github = await startMockGithub(token);
  try {
    const { file, cardId } = await runApp('studio with a mock GitHub', setPath, async (app) => {
      await checkDraftAfterRestart(app, draft);
      await checkApplied(app);
      const cardId = await checkFlashcardReview(app);
      const file = await checkSetFile(app, setPath);
      await checkPullRequest(app, github, token, setPath);
      github.isApproved = false;
      await checkLayouts(app, exported, FLASHCARD_VIEWS, ' on a flashcard');
      await checkLayouts(app, exported, DELIVERY_VIEWS, ' while a set leaves the studio');
      await app.click('[data-action="cancel-delivery"]');
      writeFileSync(setPath, JSON.stringify(file, null, 2));
      return { file, cardId };
    });
    const isExpected = ({ url }: GithubTraffic) =>
      url.startsWith('https://api.github.com/') ||
      url === `${SIGN_IN_PAGE}/code` ||
      url === 'https://github.com/login/oauth/access_token';
    checkAll(
      'every request about the pull request was meant for GitHub',
      `${github.traffic.length} to the mock, none at the trap, ${github.github.pullRequests.length} pull request`,
      [
        ...github.traffic.filter((request) => !isExpected(request)).map(({ url }) => url),
        ...requests.slice(trapped),
        ...mock.slice(modelRequests).map(({ path }) => path),
      ],
    );

    const saved = readDatabase();
    await runApp('studio after a restart', null, (app) =>
      checkIntakeAfterRestart(app, saved, cardId),
    );
    rmSync(APP_DATA, { recursive: true });
    await runApp('set of a friend', null, async (app) => {
      await checkSetOfFriend(app, file);
      await checkSubjectFilter(app, file);
    });
  } finally {
    await github.close();
  }
}

const OWN_SUBJECT = { id: 'ekonomia-menedzerska', name: 'Ekonomia menedżerska' };
/** In the order that they are added. The last one is then moved up. */
const OWN_TOPICS = [
  { label: 'Zajęcia 1', title: 'Popyt i podaż' },
  { label: '', title: 'Powtórka przed kolokwium' },
  { label: 'Wykład 3', title: 'Elastyczność popytu' },
] as const;
const FULL_TOPIC = OWN_TOPICS[2];
const FULL_NAME = `${FULL_TOPIC.label} · ${FULL_TOPIC.title}`;
const TOPIC_FILES = [
  materialFile('pdf', 'elastycznosc-skrypt.pdf', 'drop'),
  materialFile('pptx', 'elastycznosc-slajdy.pptx'),
  materialFile('markdown', 'notatki-z-wykladu.md'),
  materialFile('text', 'transkrypcja-wykladu.txt'),
];

/** Of another topic. The long name has no space to break at. */
const OTHER_FILES = [
  materialFile('markdown', 'popyt-i-podaz-notatki.md'),
  materialFile('pdf', 'zadania-z-popytu-i-podazy-na-cwiczenia-w-semestrze-zimowym.pdf', 'drop'),
];

const TOPIC_ROWS = `[...document.querySelectorAll('[data-topic-id]')].map(({ dataset }) => ({ ...dataset }))`;
const OPEN_TOPIC = dataOf('openTopic');
const TOPIC_JOB = dataOf('topicJob');
const TOPIC_PANEL = dataOf('topicPanel');
const TOPIC_REFUSAL = dataOf('topicRefusal');
const MADE_BY = dataOf('mapMadeBy');
const SHOWN_FILES = `[...document.querySelectorAll('[data-topic-file]')].map(({ dataset }) => [dataset.topicFile, dataset.format])`;
const POINT_IDS = `[...document.querySelectorAll('[data-map-node]')].map((node) => node.dataset.mapNode).sort()`;

const topicNamed = (title: string) => {
  const row = query(TABLES.topics).find((topic) => topic.title === title);
  if (row === undefined) throw new Error(`No topic ${title} is saved`);
  return String(row.id);
};
const topicOrder = () => query(TABLES.topics).map(({ title }) => title);
const filesOf = (topicId: string) =>
  query(TABLES.topicFiles).filter(({ topic_id }) => topic_id === topicId);
const mapOf = (topicId: string) =>
  query(TABLES.topicMaps).find(({ topic_id }) => topic_id === topicId);
const pointsOf = (topicId: string): string[] =>
  JSON.parse(String(mapOf(topicId)?.subject))
    .mindMap.nodes.map(({ id }: { id: string }) => id)
    .sort();

function writeTopicFiles(): void {
  mkdirSync(MATERIAL_FOLDER, { recursive: true });
  const contents = {
    pdf: readFileSync(join(PROJECT, 'src-tauri/tests/fixtures/chrome-lecture.pdf')),
    pptx: presentation(LECTURE_SLIDES),
    markdown: LECTURE_NOTES,
    text: LECTURE_TRANSCRIPT,
  };
  for (const { format, path } of [...TOPIC_FILES, ...OTHER_FILES]) {
    writeFileSync(path, contents[format]);
  }
}

interface ShownFile {
  readonly name: string;
  readonly format: string;
  readonly badge: string;
  readonly topic: string;
}

const SUBJECT_FILES = `(() => {
  const card = document.querySelector('[data-subject-files]');
  const text = (element) => element.innerText.replace(/\\s+/g, ' ').trim();
  const { top } = card.getBoundingClientRect();
  return {
    title: text(card.querySelector('h2')).replace(/^[^\\p{L}]+/u, ''),
    isOpen: card.querySelector('h2 [aria-expanded]').ariaExpanded === 'true',
    hint: card.querySelector('.hint')?.innerText ?? null,
    files: [...card.querySelectorAll('[data-subject-file]')].map((file) => ({
      name: text(file.querySelector('.row-title')),
      format: file.dataset.format,
      badge: text(file.querySelector('[data-file-badge]')),
      topic: text(file.querySelector('.row-meta')),
    })),
    tab: ${dataOf('fileTotal')},
    isBelow: [...document.querySelectorAll('.topics .organizer-card')].every(
      (other) => other === card || other.getBoundingClientRect().bottom <= top),
    isStop: card.querySelector('[tabindex]') !== null,
  };
})()`;
const FILE_BADGES: Record<string, string> = {
  pdf: '.pdf',
  pptx: '.pptx',
  markdown: '.md',
  text: '.txt',
};

/** Every file in SQLite of the subject made in the app, as the overview has to show it. */
const savedSubjectFiles = (): ShownFile[] =>
  query(TABLES.topics)
    .filter(({ subject_id }) => subject_id === OWN_SUBJECT.id)
    .flatMap(({ id, label, title }) =>
      filesOf(String(id)).map(({ name, format }) => ({
        name: String(name),
        format: String(format),
        badge: FILE_BADGES[String(format)] ?? '?',
        topic: label === '' ? String(title) : `${label} · ${title}`,
      })),
    );

const FILES_TOGGLE = '[data-action="toggle-files"]';
const FILES_OPEN = `(document.querySelector('${FILES_TOGGLE}')?.ariaExpanded === 'true')`;
const FILES_CHEVRON = `document.querySelector('${FILES_TOGGLE}').firstElementChild.outerHTML`;

async function setSubjectFiles(app: App, isOpen: boolean): Promise<void> {
  if ((await app.evaluate<boolean>(FILES_OPEN)) !== isOpen) await app.click(FILES_TOGGLE);
  await app.waitForValue(FILES_OPEN, isOpen);
  await settle(app);
}

/** Needs the topics of the subject on the screen, in Polish, with the files folded. */
async function checkSubjectFiles(app: App, when: string): Promise<void> {
  const folded = await app.evaluate<object>(SUBJECT_FILES);
  const foldedChevron = await app.evaluate<string>(FILES_CHEVRON);
  await app.evaluate(`document.querySelector('${FILES_TOGGLE}').focus()`);
  await app.send(KEYS.enter);
  await app.waitForValue(FILES_OPEN, true);
  await settle(app);
  const shown = await app.evaluate<object>(SUBJECT_FILES);
  const openChevron = await app.evaluate<string>(FILES_CHEVRON);
  await app.send(KEYS.space);
  await app.waitForValue(FILES_OPEN, false);
  const isFocused = await app.evaluate<boolean>(
    `document.activeElement === document.querySelector('${FILES_TOGGLE}')`,
  );
  const files = savedSubjectFiles();
  const expected = {
    isOpen: true,
    title: `Wszystkie pliki: ${files.length}`,
    hint:
      files.length === 0
        ? 'Ten przedmiot nie ma jeszcze plików. Pierwszy dodasz w wybranym temacie.'
        : null,
    files,
    tab: files.length === 0 ? null : String(files.length),
    isBelow: true,
    isStop: false,
  };
  const expectedFolded = { ...expected, isOpen: false, hint: null, files: [] };
  checkAll(
    `below the topics, a folded card counts the files and shows each with its type and its topic ${when}`,
    files.map(({ badge, name, topic }) => `${badge} ${name} (${topic})`).join(' | ') ||
      expected.hint ||
      '',
    [
      ...(isDeepStrictEqual(folded, expectedFolded)
        ? []
        : [`folded ${JSON.stringify(folded)}, not ${JSON.stringify(expectedFolded)}`]),
      ...(isDeepStrictEqual(shown, expected)
        ? []
        : [`shown ${JSON.stringify(shown)}, not ${JSON.stringify(expected)}`]),
      ...(foldedChevron === openChevron ? ['the chevron does not change'] : []),
      ...(isFocused ? [] : ['the focus leaves the button']),
    ],
  );
}

async function checkFilesOfTwoTopics(app: App): Promise<void> {
  const [topic] = OWN_TOPICS;
  await openTopics(app, topic.title);
  for (const [index, file] of OTHER_FILES.entries()) {
    await giveTopicFile(app, file);
    await app.waitForValue(`${SHOWN_FILES}.length`, index + 1);
    await app.waitForValue(TOPIC_JOB, 'idle');
  }
  const topics = new Set(savedSubjectFiles().map((file) => file.topic));
  await checkSubjectFiles(app, `with files in ${topics.size} topics`);
  check(
    'the files of the overview are in two topics and of all four types',
    topics.size === 2 && new Set(savedSubjectFiles().map(({ badge }) => badge)).size === 4,
    [...topics].join(', '),
  );
  await setSubjectFiles(app, true);
  await photographStep(app, 'subject-files');
  await setSubjectFiles(app, false);
}

const MANY_TOPICS = 7;
const MATERIALS_TITLE = 'Materiały z zajęć (PDF)';

/** Enough for a list as high as it gets. Written by hand to save time, only while the app is closed. */
function saveManyTopics(): void {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'));
  try {
    const topic = sqlite.prepare('INSERT INTO course_topics VALUES (?, ?, ?, ?, ?, ?)');
    const file = sqlite.prepare('INSERT INTO topic_files VALUES (?, ?, ?, ?, ?)');
    for (let index = 1; index <= MANY_TOPICS; index += 1) {
      const id = randomUUID();
      const label = `Zajęcia ${index + 3}`;
      topic.run(id, OWN_SUBJECT.id, label, MATERIALS_TITLE, OWN_TOPICS.length + index, index);
      const pages = JSON.stringify([{ number: 1, text: 'Notatka.' }]);
      file.run(id, `materialy-${twoDigits(index)}.pdf`, 'pdf', pages, index);
    }
  } finally {
    sqlite.close();
  }
}

const MANY_TOPICS_VIEWS: readonly View[] = [false, true].map((isOpen) => ({
  name: `topics-many-files-${isOpen ? 'open' : 'folded'}`,
  open: async (app) => {
    await openTopics(app, MATERIALS_TITLE);
    await setSubjectFiles(app, isOpen);
    await scrollTo(app, '[data-subject-files]', 'end');
  },
}));

const MANY_FILES = 30;

/** Written by hand, because a topic takes ten files from the app. Only while the app is closed. */
function saveManyFiles(): void {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'));
  try {
    const insert = sqlite.prepare('INSERT INTO topic_files VALUES (?, ?, ?, ?, ?)');
    const topicId = topicNamed(OWN_TOPICS[1].title);
    for (let index = 1; index <= MANY_FILES; index += 1) {
      const pages = JSON.stringify([{ number: 1, text: 'Notatka.' }]);
      insert.run(topicId, `notatki-${twoDigits(index)}.txt`, 'text', pages, index);
    }
  } finally {
    sqlite.close();
  }
}

async function checkManyFiles(app: App): Promise<void> {
  const list = `document.querySelector('[data-subject-files-list]')`;
  await app.evaluate(INSTALL_AUDIT);
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openSubjectTopics(app);
  await setSubjectFiles(app, true);
  await app.waitForValue(`${list}?.tabIndex`, 0);
  await app.evaluate(`document.querySelector('${FILES_TOGGLE}').focus()`);
  await pressAndSettle(app, KEYS.tab);
  const reached = await app.evaluate<object>(`({
    isOnList: document.activeElement === ${list},
    hasRing: window.__audit.hasRing(),
    role: ${list}.role,
    name: document.getElementById(${list}.getAttribute('aria-labelledby'))?.innerText
      .replace(/^[^\\p{L}]+/u, '').trim(),
    height: ${list}.clientHeight,
    top: ${list}.scrollTop,
  })`);
  // An arrow scrolls for as long as it is held, and `key` releases it at once.
  await app.send(KEYS.pageDown);
  const isLastShown = `(() => {
    const [box, last] = [${list}, [...${list}.querySelectorAll('li')].at(-1)].map((element) =>
      element.getBoundingClientRect());
    return last.bottom <= box.bottom + 1 && last.top >= box.top;
  })()`;
  await app.waitForValue(isLastShown, true);
  check(
    'a long list of files takes 40% of the window, and the keyboard reaches and scrolls it',
    isDeepStrictEqual(reached, {
      isOnList: true,
      hasRing: true,
      role: 'region',
      name: `Wszystkie pliki: ${savedSubjectFiles().length}`,
      height: 0.4 * WALKTHROUGH_LAYOUT.height,
      top: 0,
    }) && savedSubjectFiles().length >= MANY_FILES,
    JSON.stringify(reached),
  );
  await photographStep(app, 'subject-files-many');
}

async function openTopics(app: App, title: string = FULL_TOPIC.title): Promise<void> {
  if ((await app.evaluate<Screen>(SCREEN)) !== 'topics') {
    await openSubjectTopics(app);
  }
  const id = topicNamed(title);
  if ((await app.evaluate(OPEN_TOPIC)) !== id) await app.click(`[data-topic-id="${id}"]`);
  await app.waitForValue(OPEN_TOPIC, id);
  await app.evaluate(`document.querySelector('[data-action="cancel-topic"]')?.click()`);
  await app.evaluate(`document.querySelector('[data-action="cancel-panel"]')?.click()`);
  await app.waitForValue(TOPIC_PANEL, null);
  await setSubjectFiles(app, false);
}

/** A subject without content opens on its topics at once. */
async function openSubjectTopics(app: App): Promise<void> {
  await goTo(app, GROUND);
  await clearFilter(app);
  await app.click(subjectRow(OWN_SUBJECT.id));
  await app.waitForScreen('topics');
}

async function openTopicMap(app: App): Promise<void> {
  await openTopics(app);
  await app.click('[data-action="open-topic-map"]');
  await app.waitForScreen('map');
  await app.waitForValue(MAP_READY, 'ready');
}

async function checkNewSubject(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openAssessments(app);
  await app.click('[data-action="new-subject"]');
  await app.waitForScreen('new-subject');
  const focused = await app.evaluate<string>('document.activeElement?.dataset.action ?? null');
  const before = query(TABLES.subjects).length;
  const refused: string[] = [];
  const taken = String(STARTER_SUBJECTS[0]?.title.pl).toUpperCase();
  for (const name of ['', '   ', taken]) {
    await typeInto(app, 'subject-name', name);
    await app.click('[data-action="create-subject"]');
    await settle(app);
    const error = await app.evaluate<string | null>(`(() => {
      const field = document.querySelector('[data-action="subject-name"]');
      const text = document.getElementById(field?.getAttribute('aria-describedby') ?? '')?.innerText;
      return field?.getAttribute('aria-invalid') === 'true' ? (text ?? null) : null;
    })()`);
    if (error !== null && error.trim() !== '') refused.push(error);
  }
  check(
    'a new subject needs a name of its own, and the field has the focus',
    focused === 'subject-name' && refused.length === 3 && query(TABLES.subjects).length === before,
    `the focus is on ${focused}, refused with ${refused.join(' | ')}`,
  );
  await typeInto(app, 'subject-name', OWN_SUBJECT.name);
  await photographStep(app, 'new-subject');
  await app.click('[data-action="create-subject"]');
  await app.waitForScreen('topics');
  await checkSubjectFiles(app, 'without topics');
  const row = query(TABLES.subjects).find(({ id }) => id === OWN_SUBJECT.id);
  const active = await app.evaluate<string[]>(ACTIVE_ROWS);
  check(
    'a subject made in the app is saved, listed in the sidebar and opens on its topics',
    JSON.parse(String(row?.content)).title.pl === OWN_SUBJECT.name &&
      isDeepStrictEqual(active, [OWN_SUBJECT.id]),
    `${query(TABLES.subjects).length} subjects, the active row is ${active}`,
  );
}

async function addTopic(app: App, { label, title }: (typeof OWN_TOPICS)[number]): Promise<void> {
  await app.click('[data-action="new-topic"]');
  await app.waitForValue(TOPIC_PANEL, 'form');
  await typeInto(app, 'topic-label', label);
  await typeInto(app, 'topic-title', title);
  await app.click('[data-action="save-topic"]');
  await app.waitForValue(TOPIC_PANEL, null);
  await app.waitForValue(OPEN_TOPIC, topicNamed(title));
}

async function checkTopicList(app: App): Promise<void> {
  for (const topic of OWN_TOPICS) await addTopic(app, topic);
  await app.click('[data-action="topic-up"]');
  await waitFor('the new order in SQLite', topicOrder, ([, second]) => second === FULL_TOPIC.title);
  await app.waitForValue(TOPIC_JOB, 'idle');
  const shown = await app.evaluate<{ topicId: string }[]>(TOPIC_ROWS);
  const saved = query(TABLES.topics);
  check(
    'topics have an optional number, and moving one up is saved',
    isDeepStrictEqual(
      shown.map(({ topicId }) => topicId),
      saved.map(({ id }) => id),
    ) &&
      isDeepStrictEqual(
        saved.map(({ position }) => position),
        [0, 1, 2],
      ),
    saved.map(({ label, title }) => `${label || 'no number'}: ${title}`).join(', '),
  );

  await checkSubjectFiles(app, 'without files');
  await photographStep(app, 'subject-files-empty');

  await openTopics(app, OWN_TOPICS[0].title);
  await app.click('[data-action="edit-topic"]');
  await app.waitForValue(TOPIC_PANEL, 'form');
  await typeInto(app, 'topic-title', '');
  await app.click('[data-action="save-topic"]');
  await settle(app);
  const kept = await app.evaluate<string>(TOPIC_PANEL);
  await typeInto(app, 'topic-title', OWN_TOPICS[0].title);
  await typeInto(app, 'topic-label', 'Wykład 1');
  await app.click('[data-action="save-topic"]');
  await app.waitForValue(TOPIC_PANEL, null);
  const label = query(TABLES.topics)[0]?.label;
  check(
    'a topic needs a title, and its number can be changed',
    kept === 'form' && label === 'Wykład 1',
    `without a title the ${kept} stays, then the number is ${label}`,
  );

  const problems: string[] = [];
  for (const [action, panel] of [
    ['edit-topic', 'form'],
    ['delete-topic', 'delete-topic'],
  ] as const) {
    await app.evaluate(`document.querySelector('[data-action="${action}"]').focus()`);
    await app.click(`[data-action="${action}"]`);
    await app.waitForValue(TOPIC_PANEL, panel);
    await pressAndSettle(app, KEYS.escape);
    const after = await app.evaluate<(string | null)[]>(
      `[${SCREEN}, ${TOPIC_PANEL}, document.activeElement?.dataset.action ?? null]`,
    );
    if (!isDeepStrictEqual(after, ['topics', null, action])) {
      problems.push(`${panel}: Escape leads to ${after}`);
    }
  }
  if (query(TABLES.topics).length !== OWN_TOPICS.length) problems.push('a topic is gone');
  checkAll(
    'Escape closes the form and the question of a topic and gives the focus back',
    'the form and the question about deleting',
    problems,
  );
}

async function giveTopicFile(app: App, { path, by }: Pick<MaterialFile, 'path' | 'by'>) {
  if (by === 'drop') {
    await dropFile(app, path);
    return;
  }
  await app.send({ command: 'choose', path });
  await app.click('[data-action="add-topic-file"]');
}

async function checkTopicFiles(app: App): Promise<void> {
  await openTopics(app);
  const topicId = topicNamed(FULL_TOPIC.title);
  for (const [index, file] of TOPIC_FILES.entries()) {
    await giveTopicFile(app, file);
    await app.waitForValue(`${SHOWN_FILES}.length`, index + 1);
    await app.waitForValue(TOPIC_JOB, 'idle');
  }
  const shown = await app.evaluate<string[][]>(SHOWN_FILES);
  const saved = filesOf(topicId);
  const texts = saved.map(({ pages }) => String(pages)).join('\n');
  const words = ['Elastyczność dochodowa', 'Udział w budżecie', 'Elastyczność krzyżowa'];
  check(
    'a topic takes .pdf, .pptx, .md and .txt files, dropped or picked, and keeps their text',
    isDeepStrictEqual(
      shown,
      TOPIC_FILES.map(({ name, format }) => [name, format]),
    ) &&
      isDeepStrictEqual(
        saved.map(({ name }) => name),
        TOPIC_FILES.map(({ name }) => name),
      ) &&
      words.every((word) => texts.includes(word)),
    `${shown.join(' | ')}, ${texts.length} characters`,
  );
  checkAll(
    'no path and no bytes of a file of a topic are in the app data',
    'the folder, a PDF header and a ZIP header, looked for in every file and table',
    [MATERIAL_FOLDER, '%PDF-', 'PK\x03\x04'].flatMap((trace) =>
      placesWhere((data) => data.includes(trace)).map((place) => `${trace} in ${place}`),
    ),
  );

  const before = readDatabase();
  const refusals: string[] = [];
  const problems: string[] = [];
  for (const { name, content, code } of [
    { name: 'tablica.png', content: 'x', code: 'unsupported-format' },
    { name: 'pusty.txt', content: ' \n', code: 'no-text' },
    { name: 'uszkodzony.pptx', content: 'PK\x03\x04 bez końca', code: 'damaged' },
    { name: 'za-duzy.md', content: 'a'.repeat(5 * 1024 * 1024 + 1), code: 'too-large' },
  ]) {
    const path = join(MATERIAL_FOLDER, name);
    writeFileSync(path, content);
    await giveTopicFile(app, { path, by: 'drop' });
    await waitFor(
      `the refusal of ${name}`,
      () => app.evaluate<string | null>(TOPIC_REFUSAL),
      (shownCode) => shownCode === code,
    ).catch((error: Error) => problems.push(error.message));
    const text = await app.evaluate<string>(
      `document.querySelector('[data-topic-refusal]')?.innerText ?? ''`,
    );
    refusals.push(`${name}: ${text.replace(/\s+/g, ' ')}`);
    if (text.trim() === '') problems.push(`${name}: no words`);
  }
  if (!isDeepStrictEqual(readDatabase(), before)) problems.push('SQLite changed');
  checkAll('a file that cannot be read is refused in words', refusals.join(' | '), problems);

  const [first] = TOPIC_FILES;
  if (first === undefined) return;
  await giveTopicFile(app, first);
  await waitFor(
    'the newer file in SQLite',
    () => filesOf(topicId).find(({ name }) => name === first.name)?.added_at,
    (addedAt) => addedAt !== before.topicFiles.find(({ name }) => name === first.name)?.added_at,
  );
  await app.waitForValue(TOPIC_JOB, 'idle');
  check(
    'a file with the same name replaces the earlier one',
    filesOf(topicId).length === TOPIC_FILES.length &&
      (await app.evaluate<string | null>(TOPIC_REFUSAL)) === null,
    `${filesOf(topicId).length} files, and the refusal is gone`,
  );
}

async function checkDeviceMap(
  app: App,
  mock: readonly MockRequest[],
  requests: readonly string[],
): Promise<void> {
  const sent = mock.length + requests.length;
  const topicId = topicNamed(FULL_TOPIC.title);
  await openTopics(app);
  await photographStep(app, 'topic-files');
  await app.click('[data-action="make-device-map"]');
  await app.waitForValue(MADE_BY, 'device');
  await app.waitForValue(TOPIC_JOB, 'idle');
  const status = await app.evaluate<string>(
    `document.querySelector('[data-topic-id="${topicId}"]').dataset.topicStatus`,
  );
  await openTopicMap(app);
  const points = await app.evaluate<string[]>(POINT_IDS);
  const text = (await readNodes(app)).map((node) => node.text).join(' | ');
  const words = [FULL_NAME, 'Elastyczność dochodowa', 'Substytuty'];
  check(
    'a map from the files of a topic opens on the canvas, and nothing is sent',
    status === 'ready' &&
      points.length > 5 &&
      isDeepStrictEqual(points, pointsOf(topicId)) &&
      words.every((word) => text.includes(word)) &&
      mock.length + requests.length === sent,
    `${points.length} points, ${mock.length + requests.length - sent} requests: ${text}`,
  );
  await photographStep(app, 'topic-map');

  await app.click('[data-action="cover"]');
  await app.waitForValue("document.querySelector('[data-covered]') !== null", true);
  await app.click('[data-action="cover"]');
  await app.waitForValue("document.querySelector('[data-covered]') === null", true);
  await app.click('[data-map-node="dobra-normalne"]');
  const details = await app.evaluate<string>("document.querySelector('.details-text').innerText");
  const source = await app.evaluate<string>(
    "document.querySelector('.details [data-source-place]').innerText",
  );
  const labels = (await readNodes(app)).map((node) => node.text);
  check(
    'a point shows its whole note and its slide, and no point is named after a slide',
    details.includes('popyt rośnie razem z dochodem') &&
      /^Z materiału: elastycznosc-slajdy\.pptx, slajd 3$/.test(source) &&
      !labels.some((label) => /slajd\w* \d/i.test(label)),
    `${source} | ${details}`,
  );
  await photographStep(app, 'topic-map-details');
  await app.click('[data-map-node="elastycznosc-dochodowa"]');
  await app.click('[data-action="read-topic"]');
  await app.waitForScreen('study');
  await app.click('[data-action="back"]');
  await app.waitForScreen('map');
  await goTo(app, 'review');
  await app.waitForValue(`${CARD_ID} !== undefined`, true);
  const card = await app.evaluate<string>(CARD_ID);
  await rateCard(app);
  const rated = query(TABLES.progress).find(({ card_id }) => card_id === card);
  check(
    'the map of a topic can be covered, read and reviewed like any other',
    rated?.subject_id === `topic-${topicId}`,
    `${card} is saved under ${rated?.subject_id}`,
  );

  await goTo(app, 'map');
  await app.click('[data-action="back"]');
  await app.waitForScreen('topics');
  await app.waitForValue(OPEN_TOPIC, topicId);
  const active = await app.evaluate<string[]>(ACTIVE_ROWS);
  check(
    'Back leads from the map to its topic, and its subject is the active row',
    isDeepStrictEqual(active, [OWN_SUBJECT.id]),
    `data-screen="topics", the active row is ${active}`,
  );
}

async function rateCard(app: App): Promise<void> {
  await app.evaluate(`document.querySelector('[data-action="reveal"]')?.click()`);
  await app.waitForValue(RATINGS_SHOWN, true);
  const before = query(TABLES.progress).length;
  await app.click('[data-rating="good"]');
  await waitFor(
    'the rating in SQLite',
    () => query(TABLES.progress).length,
    (count) => count === before + 1,
  );
}

const TOPIC_VIEWS: readonly View[] = [
  {
    name: 'new-subject',
    open: async (app) => {
      await app.click('[data-action="new-subject"]');
      await app.waitForScreen('new-subject');
    },
  },
  {
    name: 'topics',
    open: async (app) => {
      await openTopics(app);
      await scrollToTop(app);
    },
  },
  {
    name: 'topics-files-folded',
    open: async (app) => {
      await openTopics(app);
      await scrollTo(app, FILES_TOGGLE, 'end');
    },
  },
  {
    name: 'topics-files-open',
    open: async (app) => {
      await openTopics(app);
      await setSubjectFiles(app, true);
      await scrollTo(app, '[data-subject-files]', 'end');
    },
  },
  {
    name: 'topics-map-card',
    open: async (app) => {
      await openTopics(app);
      await scrollTo(app, '[data-action="make-device-map"]', 'end');
    },
  },
  {
    name: 'topics-without-files',
    open: (app) => openTopics(app, OWN_TOPICS[1].title),
  },
  {
    name: 'topics-form',
    open: async (app) => {
      await openTopics(app);
      await app.click('[data-action="edit-topic"]');
      await app.waitForValue(TOPIC_PANEL, 'form');
    },
  },
  {
    name: 'topics-delete',
    open: async (app) => {
      await openTopics(app);
      await app.click('[data-action="delete-topic"]');
      await app.waitForValue(TOPIC_PANEL, 'delete-topic');
    },
  },
  {
    name: 'topic-map',
    open: openTopicMap,
  },
];

const MODEL_VIEWS: readonly View[] = [
  {
    name: 'topics-with-model',
    open: async (app) => {
      await openTopics(app);
      await scrollTo(app, '[data-action="make-model-map"]', 'end');
    },
  },
];
const WORKING_VIEWS: readonly View[] = [
  {
    name: 'topics-model-working',
    open: async (app) => {
      await openTopics(app);
      await app.waitForValue(TOPIC_JOB, 'model');
      await scrollTo(app, '[data-action="cancel-model-map"]', 'end');
    },
  },
];

/** Not one of the views, because the audit measures the points of a map at 100%. */
async function photographWholeMap(app: App): Promise<void> {
  for (const layout of LAYOUTS.filter(
    ({ width, locale }) => width > MIN_WIDTH && locale === 'pl',
  )) {
    await applyLayout(app, layout);
    await openTopicMap(app);
    await app.click('[data-action="zoom-fit"]');
    await settle(app);
    const { width, height, theme } = layout;
    await saveScreenshot(app, `topic-map-whole-${width}x${height}-${theme}-pl`, layout);
  }
}

async function askForModelMap(app: App): Promise<void> {
  await app.click('[data-action="make-model-map"]');
  await app.waitForValue(TOPIC_PANEL, 'replace-map');
  await app.click('[data-action="confirm-panel"]');
}

async function checkModelMap(
  app: App,
  exported: ExportFile,
  mock: readonly MockRequest[],
): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openTopics(app);
  await checkLayouts(app, exported, MODEL_VIEWS, ' beside a model for topics');
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openTopics(app);
  const topicId = topicNamed(FULL_TOPIC.title);
  const deviceMap = mapOf(topicId);
  await app.click('[data-action="make-model-map"]');
  await app.waitForValue(TOPIC_PANEL, 'replace-map');
  await app.click('[data-action="cancel-panel"]');
  await app.waitForValue(TOPIC_PANEL, null);
  await sleep(300);
  const early = mock.length;

  let answer = () => {};
  heldNotes = {
    startsWith: '',
    until: new Promise((resolve) => {
      answer = resolve;
    }),
  };
  try {
    await askForModelMap(app);
    await app.waitForValue(TOPIC_JOB, 'model');
    await waitFor(
      'the request',
      () => posted(mock).length,
      (count) => count === 1,
    );
    await checkLayouts(app, exported, WORKING_VIEWS, ' while a model makes the map of a topic');
    await openTopics(app);
    await app.click('[data-action="cancel-model-map"]');
    await app.waitForValue(TOPIC_JOB, 'idle');
  } finally {
    answer();
    heldNotes = null;
  }
  await sleep(300);
  check(
    'a model gets the text only after the question is confirmed, and Cancel keeps the old map',
    early === 0 && isDeepStrictEqual(mapOf(topicId), deviceMap),
    `${early} requests before, ${posted(mock).length} after, the map is still made by ${mapOf(topicId)?.made_by}`,
  );

  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openTopics(app);
  await askForModelMap(app);
  await app.waitForValue(MADE_BY, 'model');
  await app.waitForValue(TOPIC_JOB, 'idle');
  await openTopicMap(app);
  const points = await app.evaluate<string[]>(POINT_IDS);
  const text = (await readNodes(app)).map((node) => node.text).join(' | ');
  check(
    'the map of a model opens on the canvas under the name of the topic',
    isDeepStrictEqual(points, pointsOf(topicId)) &&
      text.includes(FULL_NAME) &&
      text.includes('Elastyczność cenowa'),
    text,
  );
  await photographStep(app, 'topic-model-map');
}

/** Goes last, because it takes the topic apart. */
async function checkTopicRemoval(app: App): Promise<void> {
  await openTopics(app);
  const topicId = topicNamed(FULL_TOPIC.title);
  const name = TOPIC_FILES[3]?.name;
  await app.click(`[data-topic-file="${name}"] [data-action="remove-topic-file"]`);
  await app.waitForValue(`${SHOWN_FILES}.length`, TOPIC_FILES.length - 1);
  await app.waitForValue(
    `document.querySelector('[data-topic-id="${topicId}"]').dataset.topicStatus`,
    'outdated',
  );
  const left = filesOf(topicId).length;
  const others = query(TABLES.topicFiles).filter(({ topic_id }) => topic_id !== topicId);
  await app.click('[data-action="delete-topic"]');
  await app.waitForValue(TOPIC_PANEL, 'delete-topic');
  await app.click('[data-action="confirm-panel"]');
  await app.waitForValue(`${TOPIC_ROWS}.length`, OWN_TOPICS.length - 1);
  check(
    'removing a file marks the map as older than the files, and a deleted topic takes both along',
    left === TOPIC_FILES.length - 1 &&
      query(TABLES.topics).length === OWN_TOPICS.length - 1 &&
      others.length === OTHER_FILES.length &&
      isDeepStrictEqual(query(TABLES.topicFiles), others) &&
      query(TABLES.topicMaps).length === 0,
    `${left} files, then ${filesOf(topicId).length} files and ${query(TABLES.topicMaps).length} maps, and ${others.length} files of another topic stay`,
  );
  await checkSubjectFiles(app, 'after a topic is deleted');
}

const GRID_VIEWS: readonly View[] = [
  {
    name: 'assessments-grid',
    open: async (app) => {
      await openAssessments(app);
      await scrollToTop(app);
    },
  },
  {
    name: 'assessments-grid-rows',
    open: async (app) => {
      await openAssessments(app);
      await scrollTo(app, OPEN_TABLE, 'start');
    },
  },
];

const EDITED_ENTRY = `(document.activeElement?.closest('[data-entry-id]')?.dataset.entryId ?? null)`;
const rowButton = (id: unknown, action: string) =>
  `[data-entry-id="${id}"] [data-action="${action}"]`;

async function openRowForm(app: App, id: unknown, lost: string[] = []): Promise<void> {
  await press(app, rowButton(id, 'edit-entry'), lost);
  await app.waitForValue(CALENDAR_PANEL, 'entry');
  await app.waitForValue(`document.activeElement === ${TITLE_FIELD}`, true);
}

async function saveRowForm(app: App, lost: string[]): Promise<void> {
  await press(app, '[data-action="save-assessment"]', lost);
  await app.waitForValue(CALENDAR_PANEL, null);
  await settle(app);
}

/** Needs the entries of `checkFullGrid`. */
async function checkGridForm(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openAssessments(app);
  const lost: string[] = [];
  const before = savedEntries();
  await press(app, '[data-action="add-assessment"]', lost);
  await app.waitForValue(CALENDAR_PANEL, 'entry');
  await app.waitForValue(`document.activeElement === ${TITLE_FIELD}`, true);
  const date = await app.evaluate<string>(
    `document.querySelector('[data-action="entry-date"]').value`,
  );
  const due = inDays(12);
  await fillEntry(app, { title: 'Kampania marki', subject: '', kind: 'project' });
  await typeInto(app, 'entry-date', isoDay(due));
  await typeInto(app, 'entry-time', '9:30');
  await typeInto(app, 'entry-weight', '25');
  await photographStep(app, 'assessments-add');
  await saveRowForm(app, lost);
  const [added, ...more] = entriesSince(before);
  if (added === undefined) throw new Error('The form of the assessments saved nothing');
  const after = await app.evaluate<object>(
    `({ message: ${SAVED_MESSAGE}, focused: ${EDITED_ENTRY}, action: ${FOCUSED_ACTION} })`,
  );
  check(
    'an assessment added on the assessments is saved without a subject, with its hour and weight',
    date === isoDay(new Date()) &&
      more.length === 0 &&
      describeEntry(added) === plainEntry(null, 'project', 'Kampania marki', due, 25, '09:30') &&
      isDeepStrictEqual(after, {
        message: '✓ Zapisano: Kampania marki: Projekt',
        focused: added.id,
        action: 'edit-entry',
      }),
    `${describeEntry(added)}, then ${JSON.stringify(after)}`,
  );
  const open = () => savedEntries().filter(({ is_completed }) => is_completed === 0);
  await checkGrid(app, 'after one is added on the screen', open());

  const steps = [
    { title: 'Kampania marki', subject: 'statistics', kind: 'exam' },
    { title: 'Kampania marki 2', subject: 'statistics', kind: 'project' },
    { title: 'Kampania marki 2', subject: '', kind: 'exam' },
  ];
  const problems: string[] = [];
  const others = () => savedEntries().filter(({ id }) => id !== added.id);
  const untouched = others();
  for (const step of steps) {
    await openRowForm(app, added.id, lost);
    await fillEntry(app, step);
    if (step.kind === 'exam' && step.subject !== '') await photographStep(app, 'assessments-edit');
    await saveRowForm(app, lost);
    const row = savedEntries().find(({ id }) => id === added.id);
    const expected = plainEntry(step.subject || null, step.kind, step.title, due, 25, '09:30');
    const shown = row === undefined ? 'nothing' : describeEntry(row);
    if (shown !== expected) problems.push(`${shown} instead of ${expected}`);
    if (!isDeepStrictEqual(others(), untouched)) problems.push(`${expected} changed another row`);
    const focused = await app.evaluate<string | null>(EDITED_ENTRY);
    if (focused !== added.id) problems.push(`${expected} leaves the focus on ${focused}`);
    await checkGrid(
      app,
      `after an edit to ${step.kind} with ${step.subject || 'no subject'}`,
      open(),
    );
  }
  checkAll(
    'an edit moves an assessment between the columns, to a subject and back to none, and keeps the rest',
    steps.map(({ subject, kind }) => `${kind} with ${subject || 'no subject'}`).join(', '),
    problems,
  );

  const unchanged = readDatabase();
  await openRowForm(app, added.id, lost);
  await typeInto(app, 'entry-weight', '0');
  await press(app, '[data-action="save-assessment"]', lost);
  const refused = await app.evaluate<unknown[]>(
    `[${CALENDAR_PANEL}, ${ALERT_COUNT}, document.querySelector('[data-action="entry-weight"]').ariaInvalid]`,
  );
  await app.evaluate(`${TITLE_FIELD}.focus()`);
  for (const key of [KEYS.f, KEYS.z, KEYS.good]) await pressAndSettle(app, key);
  const typed = await app.evaluate<string>(`${TITLE_FIELD}.value`);
  await pressAndSettle(app, KEYS.escape);
  const left = await app.evaluate<unknown[]>(
    `[${SCREEN}, ${CALENDAR_PANEL}, ${EDITED_ENTRY}, ${FOCUSED_ACTION}]`,
  );
  check(
    'a weight of 0 is refused with an alert, and Escape in a field closes the form and writes nothing',
    isDeepStrictEqual(refused, ['entry', 1, 'true']) &&
      typed.includes('fz3') &&
      isDeepStrictEqual(left, ['assessments', null, added.id, 'edit-entry']) &&
      isDeepStrictEqual(readDatabase(), unchanged),
    `${refused}, "${typed}", then ${left}`,
  );

  const done = savedEntries().find(({ is_completed }) => is_completed === 1);
  await app.evaluate(`document.querySelector('[data-completed]').setAttribute('open', '')`);
  await openRowForm(app, done?.id, lost);
  await typeInto(app, 'entry-title', 'Oddany w terminie');
  await saveRowForm(app, lost);
  const edited = savedEntries().find(({ id }) => id === done?.id);
  check(
    'an edited assessment stays completed, and no form loses the focus',
    edited?.note === 'Oddany w terminie' && edited.is_completed === 1 && lost.length === 0,
    `${edited === undefined ? 'nothing' : describeEntry(edited)}, lost on ${lost.join(', ') || 'nothing'}`,
  );
}

const newestEntry = () => {
  const entry = savedEntries().find(({ note }) => note.startsWith('Kampania marki'));
  if (entry === undefined) throw new Error('The entry of checkGridForm is not saved');
  return entry.id;
};

const FORM_VIEWS: readonly View[] = [
  {
    name: 'assessments-add',
    open: async (app) => {
      await openAssessments(app);
      await scrollToTop(app);
      await app.click('[data-action="add-assessment"]');
      await app.waitForValue(CALENDAR_PANEL, 'entry');
      await settle(app);
      await scrollTo(app, '[data-panel="entry"]', 'nearest');
    },
  },
  {
    name: 'assessments-edit',
    open: async (app) => {
      await openAssessments(app);
      await app.click(rowButton(newestEntry(), 'edit-entry'));
      await app.waitForValue(CALENDAR_PANEL, 'entry');
      await settle(app);
      await scrollTo(app, '[data-panel="entry"]', 'nearest');
    },
  },
];

/** A subject with an exam alone, one with a project alone, one with both, and entries without one. */
async function checkFullGrid(app: App, exported: ExportFile): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openAssessments(app);
  const marketing = 'Strategie marketingu internetowego';
  for (const [text, days] of [
    ['ekonomia menedżerska projekt za 8 dni', 8],
    ['mikro egzamin za 9 dni', 9],
    [`${marketing} egzamin za 11 dni`, 11],
    ['stats kolokwium za 14 dni', 14],
    ['stats projekt za 16 dni', 16],
    ['stats wejściówka za 18 dni', 18],
    ['stats zaliczenie za 21 dni', 21],
    ['oddać esej za 30 dni', 30],
  ] as const) {
    await addEntry(app, text, isoDay(inDays(days)));
  }
  const saved = savedEntries();
  await checkGrid(app, 'with a subject of every sort', saved);
  const grid = gridOf(saved).map(({ subject, exams, projects }) =>
    [subject, exams.length, projects.length].join(' '),
  );
  const titles = await app.evaluate<string[]>(
    `[...document.querySelectorAll('${OPEN_TABLE} [data-subject-row=""] .row-title')].map((title) => title.innerText)`,
  );
  check(
    'a lone exam and a lone project have an empty cell opposite, and an entry without a subject stays in sight',
    isDeepStrictEqual(grid, [
      `${OWN_SUBJECT.id} 0 1`,
      'microeconomics 1 0',
      ' 2 0',
      'statistics 3 1',
    ]) && isDeepStrictEqual(titles, [`${marketing}: Egzamin`, 'Oddać esej']),
    `${grid.join(', ')}; without a subject: ${titles.join(', ')}`,
  );
  await photographStep(app, 'assessments-grid');
  await checkLayouts(app, exported, GRID_VIEWS, ' in the grid of assessments');

  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openAssessments(app);
  const project = saved.find(({ subject_id }) => subject_id === OWN_SUBJECT.id);
  await app.click(`[data-entry-id="${project?.id}"] [data-action="complete-entry"]`);
  await app.waitForValue(`${OPEN_ENTRY_IDS}.includes('${project?.id}')`, false);
  await app.evaluate(`document.querySelector('[data-completed]').setAttribute('open', '')`);
  await settle(app);
  const isCompleted = ({ is_completed }: EntryRow) => is_completed === 1;
  await checkGrid(
    app,
    'after one is completed',
    savedEntries().filter((entry) => !isCompleted(entry)),
  );
  await checkGrid(
    app,
    'among the completed ones',
    savedEntries().filter(isCompleted),
    COMPLETED_TABLE,
  );
}

async function checkCourseTopics(
  exported: ExportFile,
  mock: MockRequest[],
  requests: readonly string[],
): Promise<void> {
  const trapped = requests.length;
  mock.splice(0);
  writeTopicFiles();
  rmSync(APP_DATA, { recursive: true });
  const path = join(ARTIFACTS, 'export-topics.json');
  const file = await runApp('topics without a provider', path, async (app) => {
    await checkNewSubject(app);
    await checkTopicList(app);
    await checkTopicFiles(app);
    await checkSubjectFiles(app, 'with files in one topic');
    await checkDeviceMap(app, mock, requests);
    await checkFilesOfTwoTopics(app);
    await checkLayouts(app, exported, TOPIC_VIEWS, ' in the topics of a subject');
    await photographWholeMap(app);
    await applyLayout(app, WALKTHROUGH_LAYOUT);
    return exportTo(app, path);
  });
  const saved = readDatabase();
  checkExport(file, saved);

  await runApp('topics after a restart', null, async (app) => {
    await openTopicMap(app);
    const points = await app.evaluate<string[]>(POINT_IDS);
    check(
      'a subject, its topics, their files and the map survive a restart',
      isDeepStrictEqual(readDatabase(), saved) &&
        isDeepStrictEqual(points, pointsOf(topicNamed(FULL_TOPIC.title))),
      countRows(saved),
    );
  });

  rmSync(APP_DATA, { recursive: true });
  const gridPath = join(ARTIFACTS, 'export-assessments.json');
  const grid = await runApp('topics from a file', gridPath, async (app) => {
    await goTo(app, 'data');
    await chooseFile(app, 'backup.json', JSON.stringify(file));
    await app.waitForValue(IMPORT_STATE, 'ready');
    await app.click('[data-action="confirm-import"]');
    await app.waitForValue(IMPORT_STATE, 'done');
    check(
      'an export brings the subject and its topics to an empty install',
      isDeepStrictEqual(readDatabase(), saved),
      countRows(readDatabase()),
    );
    await openTopicMap(app);
    await checkFullGrid(app, exported);
    await checkGridForm(app);
    await checkLayouts(app, exported, FORM_VIEWS, ' in the form on the assessments');
    await applyLayout(app, WALKTHROUGH_LAYOUT);
    return exportTo(app, gridPath);
  });
  checkExport(grid, readDatabase());

  saveProvider('openai', 'gpt-5-mini', null);
  await runApp('topics with a cloud provider', null, async (app) => {
    await applyLayout(app, WALKTHROUGH_LAYOUT);
    await openAssessments(app);
    await checkGrid(
      app,
      'after a restart with edited ones',
      savedEntries().filter(({ is_completed }) => is_completed === 0),
    );
    await openTopics(app);
    const notice = await app.evaluate<string>(
      `document.querySelector('main').innerText.replace(/\\s+/g, ' ')`,
    );
    await sleep(500);
    check(
      'a cloud provider is named beside the button of the model',
      notice.includes('OpenAI'),
      notice.slice(-400),
    );
  });
  check(
    'topics send nothing until a map from a model is asked for',
    mock.length === 0 && requests.length === trapped,
    `${mock.length} at the mock, ${requests.length - trapped} at the trap`,
  );

  saveProvider('custom', 'mock-notes', `${MOCK_ORIGIN}/v1`);
  await runApp('topics with a mock model', null, async (app) => {
    await checkModelMap(app, exported, mock);
    await checkTopicRemoval(app);
  });
  saveManyTopics();
  await runApp('topics with a long list', null, (app) =>
    checkLayouts(app, exported, MANY_TOPICS_VIEWS, ' beside a long list of topics'),
  );
  saveManyFiles();
  await runApp('topics with many files', null, checkManyFiles);
  checkMockTraffic('the topics', mock, requests.slice(trapped));
}

const OPEN_TEST_SUBJECT = 'microeconomics';
/** The topic that `OPEN_QUESTIONS` are about. */
const ASKED_TOPIC = 'price-elasticity';
type SelfVerdict = 'correct' | 'partial' | 'incorrect';

const TEST_VIEW = dataOf('openTest');
const TEST_POSITION = dataOf('testPosition');
const TEST_FAILURE = dataOf('testFailure');
const FAILURE_TEXT = `(document.querySelector('[data-test-failure]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null)`;
const TEST_SCORE = dataOf('testScore');
const TEST_VERDICT = dataOf('testVerdict');
const TEST_DRAFT = `(document.querySelector('[data-action="test-answer"]')?.value ?? null)`;
const TEST_QUESTION_TEXT = `(document.querySelector('[data-test-heading="question"]')?.innerText ?? null)`;
const SHOWN_REFERENCE = `(document.querySelector('[data-test-reference]')?.textContent ?? null)`;
const SHOWN_TERMS = `[...document.querySelectorAll('[data-term-used]')].map((badge) =>
  [badge.querySelector('[lang]').innerText, badge.dataset.termUsed === 'true'])`;
const TEST_ROWS = `[...document.querySelectorAll('[data-test-row]')].map((row) => row.dataset.testRow)`;
const FOCUSED_ACTION = 'document.activeElement?.dataset.action ?? null';
const MAIN_TEXT = `document.querySelector('main').innerText.replace(/\\s+/g, ' ')`;

const testsOf = (subjectId: string) =>
  query(TABLES.openTests).filter(({ subject_id }) => subject_id === subjectId);
const answersOf = (testId: unknown) =>
  query(TABLES.openAnswers).filter(({ test_id }) => test_id === testId);

/** Whatever the subject was showing, this ends on its test, without a saved test open on top. */
async function openTestTab(app: App, subjectId = OPEN_TEST_SUBJECT): Promise<void> {
  await goTo(app, GROUND);
  await clearFilter(app);
  await app.click(subjectRow(subjectId));
  await app.waitForValue(`['map', 'topics'].includes(${SCREEN})`, true);
  await goTo(app, 'open-test');
}

/** Gives up the test that is running, if there is one. */
async function openTestSetup(app: App, subjectId?: string): Promise<void> {
  await openTestTab(app, subjectId);
  if ((await app.evaluate(TEST_VIEW)) !== 'setup') {
    await app.click('[data-action="quit-test"]');
    await app.click('[data-action="confirm-panel"]');
    await app.waitForValue(TEST_VIEW, 'setup');
  }
  await scrollToTop(app);
}

async function startTest(app: App, { scopeId = '' } = {}): Promise<void> {
  await chooseOption(app, '[data-action="test-scope"]', scopeId);
  await app.click('[data-action="start-model-test"]');
  await app.waitForValue(TEST_VIEW, 'answering');
}

/** Compares the typed answer with the reference, and returns what the screen showed. */
async function selfCheck(app: App, answer: string, verdict: SelfVerdict) {
  if (answer !== '') await typeInto(app, 'test-answer', answer);
  const question = await app.evaluate<string>(TEST_QUESTION_TEXT);
  await app.click('[data-action="compare-answer"]');
  await app.waitForValue(TEST_VIEW, 'comparing');
  const shown = await app.evaluate<{ own: string; reference: string; terms: [string, boolean][] }>(
    `({ own: document.querySelector('[data-test-own-answer]')?.textContent ?? '',
      reference: ${SHOWN_REFERENCE}, terms: ${SHOWN_TERMS} })`,
  );
  await app.click(`[data-self-verdict="${verdict}"]`);
  await app.waitForValue(TEST_VIEW, 'graded');
  return { question, verdict, ...shown };
}

async function goToNextQuestion(app: App): Promise<void> {
  await app.click('[data-action="next-question"]');
  await app.waitForValue(TEST_VIEW, 'answering');
}

/** Returns the row of the saved test. */
async function finishTest(app: App, subjectId = OPEN_TEST_SUBJECT) {
  const known = new Set(testsOf(subjectId).map(({ id }) => id));
  await app.click('[data-action="finish-test"]');
  await app.waitForValue(TEST_VIEW, 'review');
  const [saved, ...others] = testsOf(subjectId).filter(({ id }) => !known.has(id));
  if (saved === undefined || others.length > 0) throw new Error('Not one test was saved');
  await app.waitForValue(dataOf('testId'), saved.id);
  return saved;
}

interface Askable {
  readonly about: string;
  readonly text: string;
}

/** Everything in a subject that a question can be about, from its content in SQLite. */
function placesOf(
  subject: {
    readonly topics: { id: string; title: LocalizedText; body: LocalizedText }[];
    readonly glossary: { term: LocalizedText; definition: LocalizedText }[];
  },
  flashcards: { topicId: string; question: LocalizedText; answer: LocalizedText }[] = [],
): readonly Askable[] {
  return [
    ...subject.topics.map(({ title, body }) => ({ about: title.pl, text: body.pl })),
    ...subject.glossary.map(({ term, definition }) => ({ about: term.pl, text: definition.pl })),
    ...flashcards.map(({ topicId, question, answer }) => ({
      about: subject.topics.find(({ id }) => id === topicId)?.title.pl ?? question.pl,
      text: answer.pl,
    })),
  ];
}

interface WrittenQuestion {
  readonly about: string;
  readonly question: string;
  readonly reference: string;
  readonly terms: readonly string[];
}

/** Every question that the mock model wrote in its replies to `requests`. */
function questionsWritten(requests: readonly MockRequest[]): readonly WrittenQuestion[] {
  return posted(requests)
    .filter(({ body }) => body.includes(QUESTIONS_TASK))
    .flatMap(({ body }) => {
      const messages: { content: string }[] = JSON.parse(body).messages;
      const abouts = [...(messages.at(-1)?.content ?? '').matchAll(/^About: (.+)$/gm)];
      const { questions } = JSON.parse(mockAnswer(body).content) as {
        questions: (Omit<WrittenQuestion, 'about'> & { passage: number })[];
      };
      return questions.map(({ passage, question, reference, terms }) => ({
        about: abouts[passage - 1]?.[1] ?? '',
        question,
        reference: reference.trim(),
        terms,
      }));
    });
}

/** Saved questions that no reply of the model holds just so, each with its answer and its place. */
function strayQuestions(
  answers: readonly Record<string, unknown>[],
  written: readonly WrittenQuestion[],
): string[] {
  return answers
    .filter(
      (row) =>
        !written.some(
          (one) =>
            one.about === row.about &&
            one.question === row.question &&
            one.reference === row.reference &&
            isDeepStrictEqual(one.terms, JSON.parse(String(row.terms))),
        ),
    )
    .map(({ about, question }) => `"${question}" about ${about} is in no reply`);
}

/** Not a heading, and long enough to leave a part of it out. */
const isStatement = (line: string) => /(?:\p{L}{2,}\P{L}+){6,}$/u.test(line) && /[.;]$/.test(line);

const missedPlaces = (
  answers: readonly Record<string, unknown>[],
  places: readonly Askable[],
): string[] =>
  places
    .filter(({ about }) => !answers.some((row) => row.about === about))
    .map(({ about }) => `no question about ${about}`);

const starterSubject = () =>
  JSON.parse(String(query(TABLES.subjects).find(({ id }) => id === OPEN_TEST_SUBJECT)?.content));

const questionTotal = async (app: App) =>
  Number((await app.evaluate<string>(TEST_POSITION)).split('/')[1]);

/** What the start of a test must never offer, because only a model writes the questions. */
const WITHOUT_AI =
  /Pytania z materiałów|bez AI|bez internetu|na tym urządzeniu|Questions from the material|without AI|without internet|on this device/i;

const NEW_TEST_CARD = `document.querySelector('[aria-labelledby="open-test-title"]')`;
const actionsIn = (place: string) =>
  `[...${place}.querySelectorAll('[data-action]')].map(({ dataset }) => dataset.action)`;

async function checkNoProvider(app: App): Promise<void> {
  const problems: string[] = [];
  const messages: string[] = [];
  for (const locale of ['en', 'pl'] as const) {
    await applyLayout(app, { ...WALKTHROUGH_LAYOUT, locale });
    for (const subjectId of [OPEN_TEST_SUBJECT, OWN_SUBJECT.id]) {
      await openTestSetup(app, subjectId);
      const shown = await app.evaluate<{ actions: string[]; message: string | null; card: string }>(
        `({ actions: ${actionsIn(NEW_TEST_CARD)}, card: ${NEW_TEST_CARD}.innerText,
          message: document.querySelector('[data-test-no-provider]')?.innerText ?? null })`,
      );
      const alerts = await app.evaluate<number>(ALERT_COUNT);
      const expected = readJson(join(PROJECT, `src/i18n/${locale}.json`))[
        'openTest.start.noProvider'
      ];
      if (shown.message !== expected) problems.push(`${subjectId} says "${shown.message}"`);
      if (!isDeepStrictEqual(shown.actions, ['open-provider'])) {
        problems.push(`${subjectId} offers ${shown.actions.join(', ')}`);
      }
      if (WITHOUT_AI.test(shown.card)) problems.push(`${subjectId} in ${locale}: ${shown.card}`);
      if (alerts > 0) problems.push(`${alerts} alerts`);
      if (subjectId === OPEN_TEST_SUBJECT) messages.push(String(shown.message));
    }
  }
  await app.click('[data-action="open-provider"]');
  await app.waitForValue(TUTOR_VIEW, 'provider');
  await setChat(app, false);
  checkAll(
    'without a provider there is only a message and the way to choose a model: no start, no scope',
    messages.join(' | '),
    problems,
  );
}

async function checkSetup(app: App): Promise<void> {
  await openTestSetup(app);
  const text = await app.evaluate<string>(MAIN_TEXT);
  const shown = await app.evaluate<object>(`({
    actions: ${actionsIn(NEW_TEST_CARD)},
    alerts: ${ALERT_COUNT},
    tests: ${TEST_ROWS}.length,
  })`);
  const hint = await app.evaluate<string | null>(`(() => {
    const id = document.querySelector('[data-action="test-scope"]').getAttribute('aria-describedby');
    return document.getElementById(id)?.innerText ?? null;
  })()`);
  check(
    'a new test asks only for its scope, says that it covers all of the material there, and starts only with AI',
    isDeepStrictEqual(shown, {
      actions: ['test-scope', 'start-model-test', 'open-provider'],
      alerts: 0,
      tests: 0,
    }) &&
      !text.includes('Liczba pytań') &&
      text.includes('Tu znajdziesz skończone testy') &&
      (hint ?? '').includes('100'),
    `${JSON.stringify(shown)}: ${hint}`,
  );
}

/** A model that does not write the questions leaves a message, and nothing else. */
async function checkFailedQuestions(app: App, mock: readonly MockRequest[]): Promise<void> {
  await openTestSetup(app);
  const before = readDatabase();
  const problems: string[] = [];
  const seen: string[] = [];
  for (const { fault, failure, tries } of [
    { fault: 'down', failure: 'provider-error', tries: 1 },
    { fault: 'unusable', failure: 'unusable-reply', tries: 2 },
  ] as const) {
    questionsFault = fault;
    let sent = 0;
    try {
      sent = await countPosts(mock, async () => {
        await chooseOption(app, '[data-action="test-scope"]', `kb:${ASKED_TOPIC}`);
        await press(app, '[data-action="start-model-test"]', problems);
        await app.waitForValue(TEST_FAILURE, failure);
      });
    } finally {
      questionsFault = null;
    }
    const shown = await app.evaluate<unknown[]>(
      `[${TEST_VIEW}, ${ALERT_COUNT}, ${TEST_QUESTION_TEXT}, ${FOCUSED_ACTION}, ${actionsIn(NEW_TEST_CARD)}]`,
    );
    const card = await app.evaluate<string>(`${NEW_TEST_CARD}.innerText`);
    const actions = ['test-scope', 'start-model-test', 'open-provider'];
    if (!isDeepStrictEqual(shown, ['setup', 1, null, 'start-model-test', actions])) {
      problems.push(`${failure} shows ${JSON.stringify(shown)}`);
    }
    if (WITHOUT_AI.test(card)) problems.push(card);
    if (sent !== tries) problems.push(`${failure} after ${sent} requests`);
    seen.push(`${failure} after ${sent}: ${await app.evaluate<string>(FAILURE_TEXT)}`);
    await photographStep(app, `open-test-${failure}`);
  }
  if (!isDeepStrictEqual(readDatabase(), before)) problems.push('SQLite has changed');
  checkAll(
    'a failed reply and an unusable one give a message, no questions and nothing in SQLite',
    seen.join(' | '),
    problems,
  );
}

const TYPED_KEYS = [KEYS.f, KEYS.z, KEYS.again, KEYS.hard, KEYS.good, KEYS.easy, KEYS.space];

/** On the first question of a new test. Ends there, with nothing in the field. */
async function checkDraftOfTest(app: App): Promise<void> {
  const field = `document.querySelector('[data-action="test-answer"]')`;
  const progress = query(TABLES.progress);
  const position = `1/${await questionTotal(app)}`;
  await app.evaluate(`${field}.focus()`);
  for (const key of TYPED_KEYS) await app.send(key);
  await app.waitForValue(TEST_DRAFT, 'fz1234 ');
  await pressAndSettle(app, KEYS.escape);
  const after = await app.evaluate<unknown[]>(`[${SCREEN}, ${TEST_VIEW}, ${TEST_DRAFT}]`);
  check(
    'F, Z, the digits, Space and Escape in an answer are only for the text',
    isDeepStrictEqual(after, ['open-test', 'answering', 'fz1234 ']) &&
      isDeepStrictEqual(query(TABLES.progress), progress),
    `${after.join(', ')}, 0 new reviews`,
  );

  const draft = 'Pierwsza linia odpowiedzi.\n\nDruga, z polskimi znakami: zażółć.';
  await typeInto(app, 'test-answer', draft);
  const kept: unknown[] = [];
  const note = async () =>
    kept.push(await app.evaluate(`[${TEST_POSITION}, ${TEST_VIEW}, ${TEST_DRAFT}]`));
  await goTo(app, 'map');
  await goTo(app, 'open-test');
  await note();
  await openTestTab(app, OWN_SUBJECT.id);
  const elsewhere = await app.evaluate<string>(TEST_VIEW);
  await openTestTab(app);
  await note();
  check(
    'an answer in progress is kept on the way to the map and to another subject',
    elsewhere === 'setup' &&
      kept.every((one) => isDeepStrictEqual(one, [position, 'answering', draft])),
    `the other subject shows ${elsewhere}, then ${JSON.stringify(kept)}`,
  );

  const lost: string[] = [];
  await press(app, '[data-action="quit-test"]', lost);
  const asked = await app.evaluate<string>(TOPIC_PANEL);
  await pressAndSettle(app, KEYS.escape);
  const closed = await app.evaluate<unknown[]>(
    `[${SCREEN}, ${TOPIC_PANEL}, ${FOCUSED_ACTION}, ${TEST_DRAFT}]`,
  );
  await pressAndSettle(app, KEYS.escape);
  const left = await app.evaluate<string>(SCREEN);
  await openTestTab(app);
  await note();
  check(
    'Escape closes the question about giving up, then leaves, and the test waits',
    asked === 'quit-test' &&
      lost.length === 0 &&
      isDeepStrictEqual(closed, ['open-test', null, 'quit-test', draft]) &&
      left === GROUND &&
      isDeepStrictEqual(kept[2], [position, 'answering', draft]),
    `${asked}, then ${JSON.stringify(closed)}, then ${left}, back at ${JSON.stringify(kept[2])}`,
  );
  await typeInto(app, 'test-answer', '');
}

async function checkSubjectTest(app: App, mock: readonly MockRequest[]): Promise<void> {
  await openTestSetup(app);
  const before = mock.length;
  await startTest(app);
  const written = questionsWritten(mock.slice(before));
  const sent = posted(mock).length;
  await checkDraftOfTest(app);

  const subject = starterSubject();
  const [first] = subject.topics;
  const total = await questionTotal(app);
  const termsNow = async () => {
    const question = await app.evaluate<string>(TEST_QUESTION_TEXT);
    return written.find((one) => one.question === question)?.terms ?? [];
  };
  const given: (Awaited<ReturnType<typeof selfCheck>> & { answer: string })[] = [];
  const give = async (answer: string, verdict: SelfVerdict) =>
    given.push({ ...(await selfCheck(app, answer, verdict)), answer });
  const [term = ''] = await termsNow();
  await give(
    `  W tym temacie najważniejsze jest pojęcie: ${term}.\n\nReszty muszę się nauczyć 😅  `,
    'partial',
  );
  await goToNextQuestion(app);
  await give('', 'incorrect');
  await goToNextQuestion(app);
  await give("Własnymi słowami: popyt działa <b>tak</b> & 'nie inaczej'.", 'correct');
  for (let index = given.length; index < total; index += 1) {
    await goToNextQuestion(app);
    const terms = await termsNow();
    await give(index % 2 === 0 ? 'Nie pamiętam.' : `Pojęcia: ${terms.join(', ')}.`, 'partial');
  }
  const early = testsOf(OPEN_TEST_SUBJECT).length;
  const saved = await finishTest(app);
  const answers = answersOf(saved.id);
  await sleep(300);
  const late = posted(mock).length - sent;

  const expectedTerms = answers.map((row) =>
    JSON.parse(String(row.terms)).map((one: string) => [
      one,
      String(row.answer).toLowerCase().includes(one.toLowerCase()),
    ]),
  );
  const uses = expectedTerms.flat().map(([, isUsed]) => isUsed);
  check(
    'the self-check shows the reference and which of its terms the answer uses, and sends nothing',
    isDeepStrictEqual(
      given.map((one) => one.terms),
      expectedTerms,
    ) &&
      uses.includes(true) &&
      uses.includes(false) &&
      late === 0 &&
      given.every(({ reference }, index) => reference === answers[index]?.reference),
    `${uses.filter(Boolean).length} of ${uses.length} terms used in ${given.length} answers, ${late} requests`,
  );
  checkAll(
    'a test of a whole starter subject asks what the model wrote about each of its topics and terms',
    `${answers.length} questions: ${answers.map(({ about }) => about).join(', ')}`,
    [
      ...strayQuestions(answers, written),
      ...missedPlaces(answers, placesOf(subject)),
      ...(answers.length === total ? [] : [`${answers.length} questions of ${total}`]),
    ],
  );
  check(
    'a finished test is one row, with every answer as typed and judged',
    early === 0 &&
      saved.made_by === 'model' &&
      saved.locale === 'pl' &&
      isDeepStrictEqual(
        answers.map((row) => [row.position, row.question, row.answer, row.verdict, row.score]),
        given.map(({ question, answer, verdict }, index) => [
          index,
          question,
          answer.trim(),
          verdict,
          null,
        ]),
      ),
    `${early} tests before the end, then ${answers.length} answers: ${answers.map(({ verdict }) => verdict).join(', ')}`,
  );
  await checkQuitTest(app, first.id, total);
}

/** Needs a finished test of everything. */
async function checkQuitTest(app: App, topicId: string, everything: number): Promise<void> {
  await openTestSetup(app);
  await startTest(app, { scopeId: `kb:${topicId}` });
  const total = await questionTotal(app);
  for (let index = 0; index < total; index += 1) {
    if (index > 0) await goToNextQuestion(app);
    await selfCheck(app, '', 'correct');
  }
  const asked = answersOf((await finishTest(app)).id);

  const before = readDatabase();
  await openTestSetup(app);
  await startTest(app);
  const question = await app.evaluate<string>(TEST_QUESTION_TEXT);
  const whole = await questionTotal(app);
  await selfCheck(app, 'Odpowiedź, która zniknie.', 'correct');
  await goToNextQuestion(app);
  await app.click('[data-action="quit-test"]');
  await app.waitForValue(TOPIC_PANEL, 'quit-test');
  await app.click('[data-action="cancel-panel"]');
  await app.waitForValue(TOPIC_PANEL, null);
  const kept = await app.evaluate<unknown[]>(`[${TEST_POSITION}, ${TEST_VIEW}]`);
  await app.click('[data-action="quit-test"]');
  await app.waitForValue(TOPIC_PANEL, 'quit-test');
  await app.click('[data-action="confirm-panel"]');
  await app.waitForValue(TEST_VIEW, 'setup');
  check(
    'giving a test up is asked about first, and saves nothing',
    isDeepStrictEqual(kept, [`2/${whole}`, 'answering']) &&
      isDeepStrictEqual(readDatabase(), before),
    `Cancel stays at ${kept}, then SQLite is unchanged with ${before.openTests.length} tests`,
  );
  check(
    'the next test starts with what was asked about least, and still covers everything',
    asked.every((row) => row.question !== question) && whole === everything,
    `${asked.length} questions about ${topicId}, then 1 of ${whole}: ${question}`,
  );
}

async function checkTopicTest(app: App, mock: readonly MockRequest[]): Promise<void> {
  await openTestSetup(app, OWN_SUBJECT.id);
  const topicId = topicNamed(FULL_TOPIC.title);
  const scopes = await app.evaluate<string[]>(
    `[...document.querySelectorAll('[data-action="test-scope"] option')].map(({ value }) => value)`,
  );
  const withFiles = query(TABLES.topics)
    .filter(({ id }) => filesOf(String(id)).length > 0)
    .map(({ id }) => `course:${id}`);
  const before = mock.length;
  await startTest(app, { scopeId: `course:${topicId}` });
  const written = questionsWritten(mock.slice(before));
  const round = ['correct', 'partial', 'incorrect'] as const;
  const verdicts = Array.from(
    { length: await questionTotal(app) },
    (_, index) => round[index % round.length] ?? 'correct',
  );
  for (const [index, verdict] of verdicts.entries()) {
    if (index > 0) await goToNextQuestion(app);
    await selfCheck(app, `Odpowiedź numer ${index + 1}.`, verdict);
  }
  const saved = await finishTest(app, OWN_SUBJECT.id);
  const answers = answersOf(saved.id);
  const map = mapOf(topicId);
  const places = placesOf(JSON.parse(String(map?.subject)), JSON.parse(String(map?.flashcards)));
  checkAll(
    'a test of one topic with files asks about every statement in that topic, and about nothing else',
    `the scopes are ${scopes.map((scope) => scope || 'all').join(', ')}, asked about ${answers.map(({ about }) => about).join(', ')}`,
    [
      ...strayQuestions(answers, written),
      ...answers
        .filter(({ about }) => !places.some((place) => place.about === about))
        .map(({ about }) => `${about} is not in the topic`),
      ...missedPlaces(
        answers,
        places.filter(({ text }) => text.split('\n').some(isStatement)),
      ),
      ...(isDeepStrictEqual(scopes, ['', ...withFiles]) ? [] : [`scopes ${scopes}`]),
      ...(isDeepStrictEqual(
        answers.map(({ verdict }) => verdict),
        verdicts,
      )
        ? []
        : ['other verdicts']),
    ],
  );
}

/** Older versions of the app wrote questions like these on the device. */
const DEVICE_TEST = {
  id: randomUUID(),
  subjectId: 'statistics',
  answers: [
    {
      about: 'Mediana',
      question: 'Materiał mówi: „Mediana dzieli dane na pół”. Kiedy albo pod jakim warunkiem?',
      reference: 'Mediana dzieli dane na pół, gdy są ułożone od najmniejszej do największej.',
      terms: ['mediana'],
      answer: 'Gdy dane są po kolei.',
      verdict: 'correct',
    },
    {
      about: 'Średnia',
      question: 'Materiał podaje cel: „Policzyć średnią”. Co jest do tego potrzebne?',
      reference: 'Suma wszystkich wartości i ich liczba.',
      terms: [],
      answer: '',
      verdict: 'incorrect',
    },
  ],
} as const;

/** Only while the app is closed. */
function saveDeviceTest(): void {
  const { id, subjectId, answers } = DEVICE_TEST;
  const day = Date.parse('2026-12-20T10:00:00Z');
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'));
  try {
    sqlite
      .prepare("INSERT INTO open_tests VALUES (?, ?, 'pl', 'device', ?, ?)")
      .run(id, subjectId, day, day + 60_000);
    const insert = sqlite.prepare(
      `INSERT INTO open_test_answers (test_id, position, about, question, reference, terms, answer, verdict)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const [position, row] of answers.entries()) {
      const { about, question, reference, terms, answer, verdict } = row;
      insert.run(id, position, about, question, reference, JSON.stringify(terms), answer, verdict);
    }
  } finally {
    sqlite.close();
  }
}

const TESTED_SUBJECTS = [OPEN_TEST_SUBJECT, OWN_SUBJECT.id, DEVICE_TEST.subjectId];
const WRITTEN_BY = {
  device: 'Pytania powstały na tym urządzeniu.',
  model: 'Pytania ułożył model AI.',
};

/** Opens the newest test of each subject from its history and compares it with SQLite. */
async function checkTestHistory(
  app: App,
  when: string,
  subjects: readonly string[] = TESTED_SUBJECTS,
): Promise<void> {
  const before = readDatabase();
  const problems: string[] = [];
  const opened: string[] = [];
  for (const subjectId of subjects) {
    await openTestSetup(app, subjectId);
    const ids = testsOf(subjectId).map(({ id }) => String(id));
    const rows = await app.evaluate<string[]>(TEST_ROWS);
    if (ids.length === 0 || !isDeepStrictEqual(rows, ids)) {
      problems.push(`${subjectId} lists ${rows.length} of ${ids.length}`);
    }
    const lost: string[] = [];
    await press(app, `[data-test-row="${ids[0]}"]`, lost);
    await app.waitForValue(dataOf('testId'), ids[0]);
    const shown = await app.evaluate<object[]>(
      `[...document.querySelectorAll('.open-test-reviewed > li')].map((item) => ({
        question: item.querySelector('h3').textContent,
        answer: item.querySelector('[data-test-own-answer]')?.textContent ?? '',
        reference: item.querySelector('[data-test-reference]').textContent,
        verdict: item.querySelector('[data-test-verdict]').dataset.testVerdict,
      }))`,
    );
    const saved = answersOf(ids[0]).map(({ question, answer, reference, verdict }) => ({
      question,
      answer,
      reference,
      verdict,
    }));
    if (!isDeepStrictEqual(shown, saved)) problems.push(`${subjectId} shows other answers`);
    const madeBy = testsOf(subjectId)[0]?.made_by === 'device' ? 'device' : 'model';
    if (!(await app.evaluate<string>(MAIN_TEXT)).includes(WRITTEN_BY[madeBy])) {
      problems.push(`${subjectId} does not say who wrote the questions`);
    }
    await pressAndSettle(app, KEYS.escape);
    const back = await app.evaluate<unknown[]>(
      `[${TEST_VIEW}, document.activeElement?.dataset.testRow ?? null]`,
    );
    if (lost.length > 0 || !isDeepStrictEqual(back, ['setup', ids[0]])) {
      problems.push(`Escape in ${subjectId} leads to ${back}`);
    }
    opened.push(`${subjectId}: ${ids.length} tests, ${shown.length} answers`);
  }
  if (!isDeepStrictEqual(readDatabase(), before)) problems.push('SQLite has changed');
  checkAll(
    `the history opens each finished test as it was saved${when}`,
    opened.join(', '),
    problems,
  );
}

/** WebKit asks the machine, which stays online, so the page is told otherwise. */
async function setOnline(app: App, isOnline: boolean): Promise<void> {
  await app.evaluate(`(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => ${isOnline} });
    dispatchEvent(new Event(${isOnline ? "'online'" : "'offline'"}));
  })()`);
}

/** Both servers count what the page sends to them. */
async function checkCloudTest(
  app: App,
  mock: readonly MockRequest[],
  requests: readonly string[],
): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openTestSetup(app, OWN_SUBJECT.id);
  await chooseOption(app, '[data-action="test-scope"]', `course:${topicNamed(FULL_TOPIC.title)}`);
  await app.waitForValue(dataOf('notice'), 'cloud');
  const notice = await app.evaluate<string>(NOTICE_TEXT);
  await sleep(500);
  check(
    'a cloud provider is named beside the button that sends the material to it',
    notice.includes('OpenAI') && notice.includes('Nic nie wyślemy'),
    notice.replace(/\s+/g, ' '),
  );

  const before = readDatabase();
  const sent = mock.length + requests.length;
  await setOnline(app, false);
  await app.waitForValue(dataOf('notice'), 'offline');
  const read = () =>
    app.evaluate<unknown[]>(
      `[${TEST_VIEW}, document.querySelector('[data-action="start-model-test"]')?.ariaDisabled ?? null, ${TEST_QUESTION_TEXT}, ${TEST_FAILURE}]`,
    );
  const offline = await read();
  const card = await app.evaluate<string>(`${NEW_TEST_CARD}.innerText`);
  await photographStep(app, 'open-test-offline');
  await app.click('[data-action="start-model-test"]');
  await sleep(500);
  const pressed = await read();
  const late = mock.length + requests.length - sent;
  const isUnchanged = isDeepStrictEqual(readDatabase(), before);
  await setOnline(app, true);
  await app.waitForValue(dataOf('notice'), 'cloud');
  const back = await read();
  check(
    'without internet a cloud model writes no questions: a message, a dimmed button, and a click that does nothing',
    isDeepStrictEqual(offline, ['setup', 'true', null, null]) &&
      isDeepStrictEqual(pressed, offline) &&
      isDeepStrictEqual(back, ['setup', 'false', null, null]) &&
      card.includes('Brak połączenia z internetem') &&
      card.includes('gdy wróci połączenie') &&
      !WITHOUT_AI.test(card) &&
      late === 0 &&
      isUnchanged,
    `${JSON.stringify(pressed)}, ${late} requests, ${card.slice(card.indexOf('Brak')).replace(/\s+/g, ' ')}`,
  );
}

/** A test goes on with the provider that the student chooses meanwhile, and without internet. */
async function checkAnswerForCloud(
  app: App,
  mock: readonly MockRequest[],
  requests: readonly string[],
): Promise<void> {
  await openTestSetup(app);
  await startTest(app, { scopeId: `kb:${ASKED_TOPIC}` });
  await app.click('[data-action="open-provider"]');
  await app.waitForValue(TUTOR_VIEW, 'provider');
  await app.click('[data-provider-choice="openai"]');
  await typeInto(app, 'provider-model', 'gpt-5-mini');
  await app.click('[data-action="save-provider"]');
  await app.waitForValue("document.querySelector('[data-provider-saved]') !== null", true);
  await setChat(app, false);
  const sent = mock.length + requests.length;
  await typeInto(app, 'test-answer', 'Odpowiedź, której nikt nie wysyła.');
  await app.waitForValue(dataOf('notice'), 'cloud');
  const notice = await app.evaluate<string>(NOTICE_TEXT);
  await setOnline(app, false);
  await app.waitForValue(dataOf('notice'), 'offline');
  await app.click('[data-action="grade-with-model"]');
  await sleep(500);
  const waiting = await app.evaluate<string>(TEST_VIEW);
  const { reference } = await selfCheck(app, '', 'correct');
  await sleep(300);
  const late = mock.length + requests.length - sent;
  await setOnline(app, true);
  check(
    'an answer is not sent to a cloud provider before its button or without internet, where the self-check still works',
    notice.includes('OpenAI') &&
      notice.includes('Nic nie wyślemy') &&
      waiting === 'answering' &&
      reference.length > 0 &&
      late === 0,
    `${notice.replace(/\s+/g, ' ')}, then ${waiting} offline, ${late} requests`,
  );
  await openTestSetup(app);
}

/** How many requests `action` sends, with those that come late. */
async function countPosts(mock: readonly MockRequest[], action: () => Promise<void>) {
  const before = posted(mock).length;
  await action();
  await sleep(300);
  return posted(mock).length - before;
}

const startModelTest = (app: App) => startTest(app, { scopeId: `kb:${ASKED_TOPIC}` });

async function gradeAnswer(app: App, answer: string): Promise<void> {
  await typeInto(app, 'test-answer', answer);
  await app.click('[data-action="grade-with-model"]');
  await app.waitForValue(`[null, 'grading'].includes(${TEST_VIEW})`, false);
}

async function checkModelTest(app: App, mock: readonly MockRequest[]): Promise<void> {
  const [first, second, third, last] = OPEN_QUESTIONS;
  if (first === undefined || second === undefined || third === undefined || last === undefined) {
    return;
  }
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openTestSetup(app);
  const before = mock.length;
  await chooseOption(app, '[data-action="test-scope"]', `kb:${ASKED_TOPIC}`);
  await sleep(500);
  const early = mock.length - before;
  const asking = await countPosts(mock, () => startModelTest(app));
  const [sent = '', checked = '', ...later] = posted(mock)
    .slice(-asking)
    .map(({ body }) => body);
  const compared = later.slice(0, -1);
  const checkedAgain = later.at(-1) ?? '';
  const question = await app.evaluate<string>(TEST_QUESTION_TEXT);
  check(
    'a model is asked for questions only about the chosen topic and only after its button, then to check them, to compare them with the material, and to check them once more',
    early === 0 &&
      compared.length > 0 &&
      compared.every((body) => body.includes(COMPARING_TASK)) &&
      question === first.question.pl &&
      sent.includes('wzór łukowy') &&
      checked.includes(CHECKING_TASK) &&
      checkedAgain.includes(CHECKING_TASK) &&
      // The comparison may show similar sentences of other topics, as its notice says.
      ![sent, checked, checkedAgain].join().includes('linia budżetu'),
    `${early} requests before, ${asking} after (${compared.length} compare), ${sent.length} characters, ${question}`,
  );

  await typeInto(app, 'test-answer', first.answer.pl);
  await sleep(500);
  const typing = posted(mock.slice(before)).length - asking;
  const grading = await countPosts(mock, () => gradeAnswer(app, first.answer.pl));
  const expected = JSON.parse(mockAnswer(posted(mock).at(-1)?.body ?? '').content);
  const shown = await app.evaluate<{ score: string; verdict: string; text: string }>(
    `({ score: ${TEST_SCORE}, verdict: ${TEST_VERDICT}, text: document.querySelector('.open-test-feedback').innerText })`,
  );
  const expectedTexts = [...expected.right, ...expected.missing, first.reference.pl, 'Częściowo'];
  check(
    'an answer goes to the model once, only after its button, and comes back with its reasons',
    typing === 0 &&
      grading === 1 &&
      shown.score === String(expected.score) &&
      shown.verdict === 'partial' &&
      expected.right.length > 0 &&
      expected.missing.length > 0 &&
      expectedTexts.every((text) => shown.text.includes(text)),
    `${typing} requests while typing, ${grading} after, ${shown.score}/100, ${shown.verdict}, ${expected.right.length} right and ${expected.missing.length} missing`,
  );

  await goToNextQuestion(app);
  await checkCancelledGrade(app, mock, second.answer.pl);
  await gradeAnswer(app, second.answer.pl);
  const best = await app.evaluate<string>(TEST_VERDICT);

  await goToNextQuestion(app);
  await gradeAnswer(app, third.answer.pl);

  await goToNextQuestion(app);
  const wasted = await countPosts(mock, () => gradeAnswer(app, last.answer.pl));
  const failed = await app.evaluate<unknown[]>(
    `[${TEST_VIEW}, ${TEST_FAILURE}, ${ALERT_COUNT}, ${TEST_DRAFT}]`,
  );
  const checking = await countPosts(mock, async () => {
    await selfCheck(app, '', 'incorrect');
  });
  check(
    'a reply that is no grade gives an alert, keeps the answer and leaves the self-check',
    isDeepStrictEqual(failed, ['answering', 'unusable-reply', 1, last.answer.pl]) &&
      wasted === 1 &&
      checking === 0,
    `${failed.slice(0, 3)}, ${wasted} request, then ${checking} for the self-check`,
  );

  await finishWithoutAnswers(app, OPEN_QUESTIONS.length);
  const saved = await finishTest(app);
  const answers = answersOf(saved.id);
  check(
    'SQLite holds the questions and the grades as the model gave them',
    saved.made_by === 'model' &&
      best === 'correct' &&
      isDeepStrictEqual(
        answers
          .slice(0, OPEN_QUESTIONS.length)
          .map((row) => [row.about, row.question, row.reference, row.answer]),
        OPEN_QUESTIONS.map((one) => [one.about, one.question, one.reference, one.answer]).map(
          (texts) => texts.map(({ pl }) => pl),
        ),
      ) &&
      isDeepStrictEqual(
        [answers[0]?.score, answers[0]?.strengths, answers[0]?.gaps, answers[0]?.verdict],
        [expected.score, JSON.stringify(expected.right), JSON.stringify(expected.missing), null],
      ) &&
      isDeepStrictEqual([answers[3]?.score, answers[3]?.verdict], [null, 'incorrect']),
    answers.map(({ about, score, verdict }) => `${about}: ${score ?? verdict}`).join(', '),
  );
}

async function finishWithoutAnswers(app: App, index: number): Promise<void> {
  const total = await questionTotal(app);
  for (let next = index; next < total; next += 1) {
    await goToNextQuestion(app);
    await selfCheck(app, '', 'incorrect');
  }
}

/** The whole subject does not fit one request to a local model. */
async function checkLongTest(app: App, mock: readonly MockRequest[]): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await openTestSetup(app);
  const before = posted(mock).length;
  let reply = () => {};
  heldAnswer = new Promise((resolve) => {
    reply = resolve;
  });
  let progress = '';
  try {
    await app.click('[data-action="start-model-test"]');
    await waitFor(
      'the first request for questions',
      () => posted(mock).length,
      (count) => count === before + 1,
    );
    await app.waitForValue(TEST_VIEW, 'preparing');
    progress = await app.evaluate<string>(MAIN_TEXT);
    await photographStep(app, 'open-test-preparing');
  } finally {
    reply();
    heldAnswer = null;
  }
  await app.waitForValue(TEST_VIEW, 'answering');
  const sent = posted(mock).slice(before);
  // After the requests for questions come those that check them, alone and against the material.
  const asked = sent
    .map(({ body }) => [...body.matchAll(/<passage number=/g)].length)
    .filter((count) => count > 0);
  const [checks = 0, comparisons = 0] = [CHECKING_TASK, COMPARING_TASK].map(
    (task) => sent.filter(({ body }) => body.includes(task)).length,
  );
  const material = sent
    .map(({ body }) => {
      const messages: { role: string; content: string }[] = JSON.parse(body).messages;
      return messages.findLast(({ role }) => role === 'user')?.content ?? '';
    })
    .join('\n')
    .replace(/\s+/g, ' ');
  const total = await questionTotal(app);
  const [, parts] = /\b1 z (\d+)/.exec(progress) ?? [];
  checkAll(
    'a model is asked about a whole subject in several requests, which hold all of its material',
    `${asked.join(' + ')} passages, ${total} questions, "1 z ${parts}"`,
    [
      ...placesOf(starterSubject()).flatMap(({ about, text }) =>
        text
          .split(/\n+/)
          .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
          .filter((paragraph) => !material.includes(paragraph.slice(0, 60)))
          .map((paragraph) => `${about}: "${paragraph.slice(0, 60)}" was not sent`),
      ),
      ...(asked.length > 1 && String(asked.length) === parts
        ? []
        : [`${asked.length} requests for questions, the screen says ${parts}`]),
      ...(checks > 0 && comparisons > 0 && asked.length + checks + comparisons === sent.length
        ? []
        : [`${checks} requests that check, ${comparisons} that compare, ${sent.length} in all`]),
      ...(total === asked.reduce((sum, count) => sum + count, 0) ? [] : [`${total} questions`]),
    ],
  );
  await photographStep(app, 'open-test-long');
}

async function checkCancelledGrade(
  app: App,
  mock: readonly MockRequest[],
  answer: string,
): Promise<void> {
  let reply = () => {};
  heldAnswer = new Promise((resolve) => {
    reply = resolve;
  });
  const lost: string[] = [];
  let during: unknown[] = [];
  try {
    await typeInto(app, 'test-answer', answer);
    const before = posted(mock).length;
    await press(app, '[data-action="grade-with-model"]', lost);
    await waitFor(
      'the request about the answer',
      () => posted(mock).length,
      (count) => count === before + 1,
    );
    during = await app.evaluate<unknown[]>(`[${TEST_VIEW}, ${FOCUSED_ACTION}]`);
    await press(app, '[data-action="cancel-test-request"]', lost);
  } finally {
    reply();
    heldAnswer = null;
  }
  await sleep(300);
  const after = await app.evaluate<unknown[]>(
    `[${TEST_VIEW}, ${TEST_FAILURE}, ${FOCUSED_ACTION}, ${TEST_DRAFT}]`,
  );
  check(
    'cancelling a grade keeps the answer, and a late reply changes nothing',
    lost.length === 0 &&
      isDeepStrictEqual(during, ['grading', 'cancel-test-request']) &&
      isDeepStrictEqual(after, ['answering', null, 'grade-with-model', answer]),
    `${during}, then ${JSON.stringify(after)}`,
  );
}

/** A finished test in English, for the pictures of the history. */
async function takeEnglishTest(app: App): Promise<void> {
  await applyLayout(app, { ...WALKTHROUGH_LAYOUT, locale: 'en' });
  await openTestSetup(app);
  await startModelTest(app);
  for (const [index, { answer }] of OPEN_QUESTIONS.entries()) {
    if (index > 0) await goToNextQuestion(app);
    if (index < 3) await gradeAnswer(app, answer.en);
    else await selfCheck(app, answer.en, 'incorrect');
  }
  await finishWithoutAnswers(app, OPEN_QUESTIONS.length);
  await finishTest(app);
}

const layoutLocale = (app: App) => app.evaluate<Locale>('document.documentElement.lang');
async function typedAnswer(app: App): Promise<string> {
  const locale = await layoutLocale(app);
  const shown = await app.evaluate<string>(TEST_QUESTION_TEXT);
  const asked = OPEN_QUESTIONS.find(({ question }) => question[locale] === shown);
  if (asked === undefined) throw new Error(`No answer to "${shown}"`);
  return asked.answer[locale];
}

const NO_MODEL_VIEWS: readonly View[] = [
  { name: 'open-test-no-provider', open: (app) => openTestSetup(app) },
];
/** Only while the page is told that there is no internet. */
const OFFLINE_TEST_VIEWS: readonly View[] = [
  { name: 'open-test-setup-offline', open: (app) => openTestSetup(app) },
];
/** The feedback goes on from the question. */
const MODEL_TEST_VIEWS: readonly View[] = [
  { name: 'open-test-setup-model', open: (app) => openTestSetup(app) },
  {
    name: 'open-test-failure',
    open: async (app) => {
      await openTestSetup(app);
      questionsFault = 'down';
      try {
        await app.click('[data-action="start-model-test"]');
        await app.waitForValue(TEST_FAILURE, 'provider-error');
      } finally {
        questionsFault = null;
      }
      await scrollToTop(app);
    },
  },
  {
    name: 'open-test-comparing',
    open: async (app) => {
      await openTestSetup(app);
      await startModelTest(app);
      await typeInto(app, 'test-answer', await typedAnswer(app));
      await app.click('[data-action="compare-answer"]');
      await app.waitForValue(TEST_VIEW, 'comparing');
      await scrollToTop(app);
    },
  },
  {
    name: 'open-test-question',
    open: async (app) => {
      await openTestSetup(app);
      await startModelTest(app);
      await typeInto(app, 'test-answer', await typedAnswer(app));
      await scrollToTop(app);
    },
  },
  {
    name: 'open-test-feedback',
    open: async (app) => {
      await gradeAnswer(app, await typedAnswer(app));
      await app.waitForValue(TEST_VIEW, 'graded');
      await settle(app);
      await scrollToTop(app);
      await scrollTo(app, '[data-test-position]', 'end');
    },
  },
  {
    name: 'open-test-history',
    open: async (app) => {
      await openTestSetup(app);
      await scrollTo(app, '[data-test-row]:last-of-type', 'end');
      await app.evaluate(`document.querySelector('main').scrollTo(0, 100_000)`);
    },
  },
  {
    name: 'open-test-review',
    open: async (app) => {
      await openTestSetup(app);
      const locale = await layoutLocale(app);
      const test = testsOf(OPEN_TEST_SUBJECT).find(
        (row) => row.made_by === 'model' && row.locale === locale,
      );
      await app.click(`[data-test-row="${test?.id}"]`);
      await app.waitForValue(TEST_VIEW, 'review');
      await scrollToTop(app);
    },
  },
];

/**
 * A test starts with what the earlier ones asked about least, and the checks of the model need the
 * order of the material. Only while the app is closed.
 */
function forgetOpenTests(): void {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'));
  try {
    sqlite.exec('PRAGMA foreign_keys = ON; DELETE FROM open_tests');
  } finally {
    sqlite.close();
  }
}

/** Starts with the export of `checkCourseTopics`, which has a topic with files and its map. */
async function checkOpenTests(
  exported: ExportFile,
  mock: MockRequest[],
  requests: readonly string[],
): Promise<void> {
  const trapped = requests.length;
  mock.splice(0);
  const topics: ExportFile = readJson(join(ARTIFACTS, 'export-topics.json'));
  rmSync(APP_DATA, { recursive: true });
  await runApp('open tests without a provider', null, async (app) => {
    await importFile(app, 'backup.json', topics);
    await checkNoProvider(app);
    await checkLayouts(app, exported, NO_MODEL_VIEWS, ' where a test needs a provider');
  });
  check(
    'without a provider nothing is asked for and no test is made',
    mock.length === 0 && requests.length === trapped && query(TABLES.openTests).length === 0,
    `${mock.length} at the mock, ${requests.length - trapped} at the trap, ${query(TABLES.openTests).length} tests`,
  );

  saveDeviceTest();
  saveProvider('openai', 'gpt-5-mini', null);
  await runApp('open tests with a cloud provider', null, async (app) => {
    await applyLayout(app, WALKTHROUGH_LAYOUT);
    await checkTestHistory(app, ', also with questions that an older version made on the device', [
      DEVICE_TEST.subjectId,
    ]);
    await checkCloudTest(app, mock, requests);
    await setOnline(app, false);
    await checkLayouts(app, exported, OFFLINE_TEST_VIEWS, ' where a test needs the internet');
  });
  check(
    'open-ended tests send nothing until a button of the model is pressed',
    mock.length === 0 && requests.length === trapped,
    `${mock.length} at the mock, ${requests.length - trapped} at the trap`,
  );

  saveProvider('custom', 'mock-notes', `${MOCK_ORIGIN}/v1`);
  const path = join(ARTIFACTS, 'export-open-tests.json');
  const file = await runApp('open tests with a self-check', path, async (app) => {
    await applyLayout(app, WALKTHROUGH_LAYOUT);
    await checkSetup(app);
    await checkFailedQuestions(app, mock);
    await checkSubjectTest(app, mock);
    await checkTopicTest(app, mock);
    await checkAnswerForCloud(app, mock, requests);
    await checkTestHistory(app, '');
    return exportTo(app, path);
  });
  const saved = readDatabase();
  checkExport(file, saved);
  checkMadeByModel(mock, 3);

  await runApp('open tests after a restart', null, async (app) => {
    check(
      'finished tests survive a restart',
      isDeepStrictEqual(readDatabase(), saved),
      countRows(saved),
    );
    await checkTestHistory(app, ' after a restart');
  });

  rmSync(APP_DATA, { recursive: true });
  await runApp('open tests from a file', null, async (app) => {
    await importFile(app, 'backup.json', file);
    check(
      'an export brings the finished tests to an empty install',
      isDeepStrictEqual(readDatabase(), saved) && saved.openTests.length === 4,
      countRows(readDatabase()),
    );
    await checkTestHistory(app, ' after an import');
  });

  saveProvider('custom', 'mock-notes', `${MOCK_ORIGIN}/v1`);
  forgetOpenTests();
  await runApp('open tests with a mock model', null, async (app) => {
    await checkModelTest(app, mock);
    await checkLongTest(app, mock);
    await takeEnglishTest(app);
    await checkLayouts(app, exported, MODEL_TEST_VIEWS, ' in an open-ended test');
  });
  checkMadeByModel(mock, 2, ' with a grade');
  checkMockTraffic('the open-ended tests', mock, requests.slice(trapped));
}

/** All the tests in SQLite, except the one that `saveDeviceTest` wrote there by hand. */
function checkMadeByModel(mock: readonly MockRequest[], count: number, of = ''): void {
  const written = questionsWritten(mock);
  const tests = query(TABLES.openTests).filter(({ id }) => id !== DEVICE_TEST.id);
  const answers = tests.flatMap(({ id }) => answersOf(id));
  checkAll(
    `every question of the finished tests${of} is one that the model wrote`,
    `${answers.length} questions in ${tests.length} tests, ${written.length} written`,
    [
      ...strayQuestions(answers, written),
      ...tests
        .filter(({ made_by }) => made_by !== 'model')
        .map(({ id }) => `${id} was not made by a model`),
      ...(tests.length === count ? [] : [`${tests.length} tests, not ${count}`]),
    ],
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
  const mock: MockRequest[] = [];
  const mockServer = await startMock(mock);
  // A key left by a run that broke off belongs to an older build, which macOS would ask about.
  for (const account of [KEY_ACCOUNT, GITHUB_ACCOUNT]) deleteFromKeychain(account);
  try {
    checkSandbox();

    const exportPath = join(ARTIFACTS, 'export.json');
    const { exported, nodes } = await runApp('first start', exportPath, async (app) => {
      await checkFirstStart(app);
      await checkChoices(app);
      await checkSystemChoice(app);
      const chosen = query(TABLES.settings);
      await checkDrawer(app);
      await checkCover(app);
      await checkReview(app);
      await checkExercise(app);
      await checkOrganizer(app);
      await openMap(app);
      const nodes = await readNodes(app);
      for (const { setting } of CHOICES) {
        await choose(app, setting, String(chosen.find(({ key }) => key === setting)?.value));
      }
      await checkSingleKeysOff(app);
      saveConversation();
      saveTicks();
      return { nodes, exported: await exportTo(app, exportPath) };
    });
    const original = readDatabase();
    checkExport(exported, original);

    await runApp('restart', null, async (app) => {
      await app.send({ command: 'resize', ...WALKTHROUGH_LAYOUT });
      await checkRestart(app, original, nodes);
      await photographStep(app, 'after-restart');
      await checkExerciseAfterRestart(app);
      await checkOrganizerAfterRestart(app, original);
    });
    check(
      'a restart changes nothing in SQLite',
      isDeepStrictEqual(readDatabase(), original),
      countRows(original),
    );

    rmSync(APP_DATA, { recursive: true });
    await runApp('empty install', null, async (app) => {
      await checkLayouts(app, exported, EMPTY_VIEWS, ' on an empty install');
      await checkTutorOff(app);
      await checkDirectEntry(app);
      await checkTextImport(app);
      await checkRefusedText(app);
    });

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

    makeFlashcardDue();
    await runApp('restart after import', null, async (app) => {
      await checkDueCards(app);
      await checkFlashcard(app);
      await checkRestart(app, original, nodes);
      await chooseSingleKeys(app, true);
      await checkCancelledExport(app);
      await checkSidebar(app);
      await checkLayouts(app, exported);
      await checkClosing(app);
      await checkFullScreen(app);
      await checkChatSize(app);
      await checkCritique(app);
      await checkSettings(app, exported);
      await checkMouse(app);
      await checkShortcuts(app);
      await checkZoom(app);
      await checkFonts(app);
      await checkCanary(app, requests);
      await choose(app, 'theme', 'system');
    });
    for (const theme of THEMES) {
      await runApp(
        `${theme} system`,
        null,
        (app) => checkSystemTheme(app, theme),
        SYSTEM_THEME_ARGS[theme],
      );
    }
    check(
      'no request reached the loopback mock while offline',
      mock.length === 0,
      `${mock.length} at ${MOCK_ORIGIN}`,
    );

    // The Tutor against the mock. The canary is the only request the trap may hold.
    const trapped = requests.length;
    rmSync(APP_DATA, { recursive: true });
    const key = madeUpKey();
    const tutorExportPath = join(ARTIFACTS, 'export-tutor.json');
    await runApp('Tutor with a mock model', tutorExportPath, (app) =>
      checkTutor(app, key, mock, tutorExportPath),
    );
    const tutorSaved = readDatabase();
    await runApp('Tutor after a restart', null, async (app) => {
      await checkTutorAfterRestart(app, tutorSaved);
      await checkLayouts(app, exported, TUTOR_VIEWS, ' in the Tutor');
      await applyLayout(app, WALKTHROUGH_LAYOUT);
      await checkChatStays(app);
      await checkSubjectPicker(app);
      await checkProfessorOpens(app);
      await checkProfessorBack(app);
      await checkProfessorSubject(app);
      await checkProfessorClosing(app);
      await checkEscapeInFields(app);
      for (const singleKeys of [false, true]) await checkEscapeOrder(app, singleKeys);
      await checkRemoveKey(app);
    });
    checkMockTraffic('the Tutor', mock, requests.slice(trapped));

    await checkIntake(exported, mock, requests);
    await checkCourseTopics(exported, mock, requests);
    await checkOpenTests(exported, mock, requests);
    checkSprites();
  } finally {
    for (const account of [KEY_ACCOUNT, GITHUB_ACCOUNT]) {
      if (isInKeychain(account)) deleteFromKeychain(account);
    }
    mockServer.closeAllConnections();
    mockServer.close();
    trap.close();
    writeFileSync(join(ARTIFACTS, 'report.json'), `${JSON.stringify({ checks }, null, 2)}\n`);
  }
  if (checks.some(({ passed }) => !passed)) process.exitCode = 1;
}

await main();
