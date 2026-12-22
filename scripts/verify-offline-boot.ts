/**
 * Drives the real desktop app with the network cut off and checks what a user would see: the first
 * start, recalling a covered map, a review session, numeric exercises, the organizer, a restart,
 * moving all data to an empty install, the AI Tutor and the material studio against a local mock
 * model, a pull request against a mock GitHub, and the layout of every screen. Writes screenshots,
 * the steps of the study loop, the Tutor and the studio (walkthrough-*), the exported files and
 * report.json to artifacts/offline-boot/.
 * macOS only.
 *
 * How the network is off without touching the machine's connection:
 * - the app process runs in a kernel sandbox that denies every socket;
 * - WebKit fetches in a separate system process, so its traffic is routed to a local trap that
 *   refuses and records each request. A canary window proves the trap sees WebKit traffic.
 * - WebKit connects to loopback addresses itself, past the trap. The Tutor's mock model listens on
 *   127.0.0.1:47812 for the whole run: the offline runs must send it nothing, and the runs of the Tutor
 *   and the studio must send it all of their requests, and the trap nothing.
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
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer, type Server } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { runnerImport } from 'vite';
import {
  ELASTICITY_NOTES,
  LECTURE_PARTS,
  MARKDOWN,
  MARKERS,
  notesAbout,
  PLAIN_TEXT,
  presentation,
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
  | 'subjects'
  | 'map'
  | 'study'
  | 'review'
  | 'exercise'
  | 'tutor'
  | 'organizer'
  | 'intake'
  | 'glossary'
  | 'data';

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

type Section = Exclude<Screen, 'study' | 'exercise'>;

async function goTo(app: App, section: Section): Promise<void> {
  await app.click(`[data-action="go-${section}"]`);
  await app.waitForScreen(section);
}

const MAP_READY = `document.querySelector('[data-canvas]')?.dataset.layout`;

async function openMap(app: App): Promise<void> {
  await goTo(app, 'subjects');
  await app.click('button[data-subject-id]');
  await app.waitForScreen('map');
  for (const toggle of ['cover', 'focus']) {
    await app.evaluate(
      `document.querySelector('[data-action="${toggle}"][aria-pressed="true"]')?.click()`,
    );
  }
  await search(app, '');
  await app.waitForValue(MAP_READY, 'ready');
  await app.click('[role="treeitem"]');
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

async function openCover(app: App): Promise<void> {
  await openMap(app);
  await app.click('[data-action="cover"]');
  await app.waitForValue("document.querySelector('[data-covered]') !== null", true);
}

async function openTopic(app: App): Promise<void> {
  await openMap(app);
  await app.click('[role="treeitem"][aria-level="2"]');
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
  const html = await app.evaluate<string>('document.body.innerHTML');
  const [subject] = STARTER_SUBJECTS;
  const labels = subject?.mindMap.nodes.slice(1).map(({ label }) => label.pl) ?? [];
  checkAll(
    'Cover keeps every hidden label out of the page',
    `${labels.length} labels`,
    labels.filter((label) => html.includes(label)),
  );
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
  await goTo(app, 'subjects');
  await app.click(`button[data-subject-id="${EXERCISE.subjectId}"]`);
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
  const percent = await app.evaluate<string>("document.querySelector('[data-mastery]').innerText");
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
  await goTo(app, 'subjects');
  await app.click(`button[data-subject-id="${EXERCISE.subjectId}"]`);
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
const PLAN_IDS = `[...document.querySelectorAll('[data-plan] [data-task-id]')].map((row) => row.dataset.taskId)`;
const OPEN_ENTRY_IDS = `[...document.querySelectorAll('[data-entry-id]')]
  .filter((row) => row.closest('[data-completed]') === null).map((row) => row.dataset.entryId)`;
const FOCUSED_DAY = 'document.activeElement?.dataset.day ?? null';

async function openOrganizer(app: App): Promise<void> {
  await goTo(app, 'subjects');
  await goTo(app, 'organizer');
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
  await photographStep(app, 'organizer-preview');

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
  await photographStep(app, 'organizer-error');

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
      text: 'oddać esej za 120 dni 15%',
      preview: isoDay(inDays(120)),
      row: `, deadline, oddać esej, ${isoDay(inDays(120))}, , 15, 0`,
    },
  ];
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

function expectedPlan(): { ids: string[]; described: string } {
  const tasks = new Map<string, { id: string; priority: number; moment: string }>();
  for (const entry of savedEntries().filter(isOpen)) {
    const mastery = topicMastery(entry.subject_id);
    const needs: [string, number][] =
      mastery === null
        ? [[`entry:${entry.id}`, 0.5]]
        : [...mastery].map(([topicId, known]) => [
            `topic:${entry.subject_id}/${topicId}`,
            1 - known,
          ]);
    for (const [id, need] of needs) {
      const priority = urgencyOf(entry) * (entry.weight / 100) * need;
      if (priority > (tasks.get(id)?.priority ?? -1)) {
        tasks.set(id, { id, priority, moment: momentOf(entry) });
      }
    }
  }
  const ranked = [...tasks.values()].sort(
    (a, b) => b.priority - a.priority || a.moment.localeCompare(b.moment),
  );
  const ticked = new Set(
    query(TABLES.checks)
      .filter(({ day }) => day === isoDay(new Date()))
      .map(({ task_id }) => task_id),
  );
  const done = ranked.filter(({ id }) => ticked.has(id)).slice(0, 3);
  const open = ranked.filter(({ id }) => !ticked.has(id)).slice(0, 3 - done.length);
  const plan = [...open, ...done];
  return {
    ids: plan.map(({ id }) => id),
    described: plan.map(({ id, priority }) => `${id} ${priority.toFixed(3)}`).join(', '),
  };
}

const RISK_LABELS = { high: '◆ Krytyczne', medium: '▲ Średnie', low: '✓ Niskie' } as const;

async function checkRisks(app: App): Promise<void> {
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
  const entries = savedEntries()
    .filter(isOpen)
    .sort((a, b) => momentOf(a).localeCompare(momentOf(b)));
  const expected = entries.map((entry) => {
    const mastery = topicMastery(entry.subject_id);
    const mean =
      mastery && [...mastery.values()].reduce((sum, value) => sum + value, 0) / mastery.size;
    const filled = Math.max(1, Math.ceil(8 * Math.sqrt(urgencyOf(entry) * (1 - (mean ?? 0.5)))));
    const risk = filled > 4 ? 'high' : filled > 2 ? 'medium' : 'low';
    return { id: entry.id, risk, filled, label: RISK_LABELS[risk], mean } as const;
  });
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
    'every deadline shows its risk in 8 segments with a glyph, words and the mastery',
    shown.map(({ filled, label }) => `${label} (${filled} of 8)`).join(', '),
    shown.length === expected.length ? problems : [`${shown.length} rows, not ${expected.length}`],
  );
}

async function rateTopic(app: App, subjectId: string, topicId: string): Promise<void> {
  const subject = query(TABLES.subjects).find(({ id }) => id === subjectId);
  const nodes: { id: string; topicId?: string }[] = JSON.parse(String(subject?.content)).mindMap
    .nodes;
  const node = nodes.find((candidate) => candidate.topicId === topicId);
  await goTo(app, 'subjects');
  await app.click(`button[data-subject-id="${subjectId}"]`);
  await app.waitForScreen('map');
  await app.click(`[role="treeitem"][data-node-id="${node?.id}"]`);
  await app.click('[data-action="read-topic"]');
  await app.waitForScreen('study');
  await app.evaluate(`document.querySelector('[data-action="reveal"]')?.click()`);
  await app.waitForValue(RATINGS_SHOWN, true);
  await app.click('[data-rating="good"]');
  await app.waitForScreen('map');
}

async function checkPlan(app: App): Promise<void> {
  const first = expectedPlan();
  await app.waitForValue(PLAN_IDS, first.ids);
  check('Today ranks urgency times weight times need', true, first.described);
  await checkRisks(app);
  await photographStep(app, 'organizer-plan');

  const [, subjectId = '', topicId = ''] = /^topic:(.+)\/(.+)$/.exec(first.ids[0] ?? '') ?? [];
  const needBefore = 1 - (topicMastery(subjectId)?.get(topicId) ?? 0);
  await rateTopic(app, subjectId, topicId);
  const needAfter = 1 - (topicMastery(subjectId)?.get(topicId) ?? 0);
  await goTo(app, 'organizer');
  const second = expectedPlan();
  await app.waitForValue(PLAN_IDS, second.ids);
  check(
    'Today reorders when the mastery of a topic changes',
    needAfter < needBefore && !isDeepStrictEqual(second.ids, first.ids),
    `need of ${topicId} ${needBefore.toFixed(3)} to ${needAfter.toFixed(3)}: ${second.described}`,
  );
  await checkRisks(app);
  await photographStep(app, 'organizer-reordered');

  const ticked = second.ids[0] ?? '';
  const box = `[data-task-id="${ticked}"] [data-action="check-task"]`;
  const isTicked = () => query(TABLES.checks).some(({ task_id }) => task_id === ticked);
  await app.evaluate(`document.querySelector('${box}').focus()`);
  for (const expected of [true, false, true]) {
    await app.send(KEYS.space);
    await waitFor('the tick to be saved', isTicked, (saved) => saved === expected);
    await app.waitForValue(PLAN_IDS, expectedPlan().ids);
    await app.waitForValue(`document.activeElement === document.querySelector('${box}')`, true);
  }
  check(
    'a ticked task is saved, can be taken back, moves to the end and keeps the focus',
    true,
    `${ticked}, with Space`,
  );

  await app.send({ command: 'key', text: '7', code: 26, mod: true });
  await app.waitForScreen('subjects');
  await goTo(app, 'organizer');
  check('Command+7 works while a checkbox has the focus', true, 'data-screen="subjects"');

  const opened = expectedPlan().ids[0] ?? '';
  await app.click(`[data-task-id="${opened}"] [data-action="open-task"]`);
  await app.waitForScreen('study');
  await photographStep(app, 'organizer-task');
  await app.evaluate(`document.querySelector('[data-action="reveal"]')?.click()`);
  await app.waitForValue(RATINGS_SHOWN, true);
  await app.click('[data-rating="good"]');
  await app.waitForScreen('organizer');
  const third = expectedPlan();
  await app.waitForValue(PLAN_IDS, third.ids);
  const tickedIds = query(TABLES.checks).map(({ task_id }) => task_id);
  check(
    'rating a topic opened from the plan returns to the plan and ticks it',
    tickedIds.length === 2 && tickedIds.includes(opened),
    `${opened}, then ${third.described}`,
  );
  await photographStep(app, 'organizer-ticked');
}

async function checkEntryActions(app: App): Promise<void> {
  const credit = savedEntries().find(({ kind }) => kind === 'credit');
  const exam = savedEntries().find(
    ({ subject_id, kind }) => subject_id === null && kind === 'exam',
  );
  if (credit === undefined || exam === undefined) throw new Error('A deadline is missing');
  const isCompleted = () => savedEntries().find(({ id }) => id === credit.id)?.is_completed;
  await app.evaluate(
    `document.querySelector('[data-entry-id="${credit.id}"] [data-action="complete-entry"]').focus()`,
  );
  await app.send(KEYS.space);
  await waitFor('the credit to be completed', isCompleted, (value) => value === 1);
  await app.waitForValue(`${OPEN_ENTRY_IDS}.includes('${credit.id}')`, false);
  await app.waitForValue('document.activeElement.tagName', 'H2');
  await app.waitForValue(PLAN_IDS, expectedPlan().ids);
  check('a completed deadline is saved and leaves the list and the plan', true, credit.id);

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
  await openOrganizer(app);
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
  await photographStep(app, 'organizer-calendar');

  await app.click('[data-calendar-view="week"]');
  await app.waitForValue("document.querySelectorAll('[data-day]').length", 7);
  const week = await app.evaluate<string[]>(
    "[...document.querySelectorAll('[data-day]')].map((day) => day.dataset.day)",
  );
  check('the week view shows the chosen week', week.includes(friday), week.join(', '));
  await photographStep(app, 'organizer-week');
}

async function checkOrganizer(app: App): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  await app.send({ command: 'key', text: '4', code: 21, mod: true });
  await app.waitForScreen('organizer');
  check('Command+4 opens the Organizer', true, 'data-screen="organizer"');
  await photographStep(app, 'organizer-empty');
  await checkQuickAdd(app);
  await checkPlan(app);
  await checkEntryActions(app);
  await checkCalendar(app);
}

async function checkOrganizerAfterRestart(app: App, original: Database): Promise<void> {
  await openOrganizer(app);
  await app.waitForValue(PLAN_IDS, expectedPlan().ids);
  const open = await app.evaluate<string[]>(OPEN_ENTRY_IDS);
  const saved = savedEntries().filter(isOpen);
  await checkRisks(app);
  check(
    'deadlines, completion and ticks survive a restart',
    saved.length === 4 &&
      isDeepStrictEqual([...open].sort(), saved.map(({ id }) => id).sort()) &&
      isDeepStrictEqual(query(TABLES.entries), original.entries) &&
      isDeepStrictEqual(query(TABLES.checks), original.checks),
    `${saved.length} open and ${original.entries.length - saved.length} completed, plan ${expectedPlan().described}`,
  );
  await photographStep(app, 'organizer-after-restart');
}

async function checkDueCards(app: App): Promise<void> {
  await openOrganizer(app);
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

const EXPORT_VERSION = 7;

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
/** In the order of the rail, starting from the second, so that every key changes the screen. */
const SECTION_KEYS: readonly { section: Section; text: string; code: number }[] = [
  { section: 'review', text: '2', code: 19 },
  { section: 'tutor', text: '3', code: 20 },
  { section: 'organizer', text: '4', code: 21 },
  { section: 'intake', text: '5', code: 23 },
  { section: 'glossary', text: '6', code: 22 },
  { section: 'subjects', text: '7', code: 26 },
  { section: 'data', text: '8', code: 28 },
  { section: 'map', text: '1', code: 18 },
];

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
    const input = document.querySelector('input[type="file"]');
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
    ...[original.entries.length, 0, 0],
    ...[original.checks.length, 0, 0],
    ...[original.threads.length, 0, 0],
    ...[original.drafts.length, 0, 0],
    ...[original.studySubjects.length, 0, 0],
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
const materialOf = (body: string): string => {
  const messages: { role: string; content: string }[] = JSON.parse(body).messages;
  const asked = messages.find(({ role }) => role === 'user')?.content ?? '';
  return /<material>\n(.*)\n<\/material>/s.exec(asked)?.[1] ?? '';
};
/** Makes the mock think about one piece of material until it is told to go on. */
let heldNotes: { readonly startsWith: string; readonly until: Promise<void> } | null = null;

/** What a model would answer, worked out from the request alone: the same body, the same answer. */
function mockAnswer(body: string): MockAnswer {
  if (body.includes(NOTES_TASK)) {
    return { content: JSON.stringify(notesAbout(materialOf(body))), named: null };
  }
  const messages: { role: string; content: string }[] = JSON.parse(body).messages;
  const system = messages.find(({ role }) => role === 'system')?.content ?? '';
  const last = messages.findLast(({ role }) => role === 'user')?.content ?? '';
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
      if (heldNotes !== null && body.includes(NOTES_TASK)) {
        if (materialOf(body).startsWith(heldNotes.startsWith)) await heldNotes.until;
      }
      const message = { role: 'assistant', content: answer.content };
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
} satisfies Record<string, LocalizedText>;
const KEY_3 = { command: 'key', text: '3', code: 20, mod: true } as const;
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

async function openTutor(app: App, subjectId: string): Promise<void> {
  await goTo(app, 'subjects');
  await app.click(`button[data-subject-id="${subjectId}"]`);
  await app.waitForScreen('map');
  await goTo(app, 'tutor');
}

/** Opens the Tutor of a subject with the real Command+3. */
async function pressTutorKey(app: App, subjectId: string): Promise<void> {
  await goTo(app, 'subjects');
  await app.click(`button[data-subject-id="${subjectId}"]`);
  await app.waitForScreen('map');
  await app.send(KEY_3);
  await app.waitForScreen('tutor');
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
  await pressTutorKey(app, TUTOR_SUBJECT);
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
    'the Professor changes with the state of the Tutor',
    isDeepStrictEqual(moods, ['neutral', 'explaining', 'quiz_challenging', 'encouraging']),
    moods.join(', then '),
  );
  await checkPastedKey(app, key, mock);
  await openTutor(app, FALLBACK_SUBJECT);
  await askTutor(app, QUESTIONS.elsewhere.pl);
  await app.waitForValue(CHIP_KIND, 'fallback');
  await checkTutorExport(app, key, exportPath);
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

/** Bare shortcuts stay off in both text fields of the Tutor. */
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
  check(
    'keys typed into the API key and the question are only text',
    singleKeys === 'true' &&
      isDeepStrictEqual(places, ['tutor/provider', 'tutor/chat']) &&
      isDeepStrictEqual(query(TABLES.progress), progress),
    `single-key shortcuts on, "1234fzh " in both fields, ${places.join(' and ')}, 0 new reviews`,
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
  await pressTutorKey(app, TUTOR_SUBJECT);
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
  await pressTutorKey(app, TUTOR_SUBJECT);
  const shown = await app.evaluate<{
    status: string;
    card: string | null;
    failure: string | null;
    mood: string;
    canAsk: boolean;
  }>(`({
    status: ${TUTOR_STATUS},
    card: ${STATUS_CARD},
    failure: ${FAILURE},
    mood: ${MOOD},
    canAsk: ${QUESTION_FIELD} !== null,
  })`);
  check(
    'Command+3 opens the Tutor, which is off and calm without a provider',
    isDeepStrictEqual(shown, {
      status: 'off',
      card: 'off',
      failure: null,
      mood: 'neutral',
      canAsk: false,
    }) && query(TABLES.provider).length === 0,
    JSON.stringify(shown),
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
    name: 'tutor-chat',
    open: async (app) => {
      await openTutor(app, TUTOR_SUBJECT);
      const locale = await app.evaluate<Locale>('document.documentElement.lang');
      await askTutor(app, QUESTIONS.matched[locale]);
      await app.waitForValue(CHIP_KIND, 'related');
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
];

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
  const tabStops = () => controls().filter((element) => element.tabIndex >= 0 || element.localName === 'label');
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
  /** MM-04: whole pixels of the 64x64 sprite, on bg-subtle, framed by the sprite alone. */
  const professorProblems = (image) => {
    const { width, height } = image.getBoundingClientRect();
    const scale = width / 64;
    const drawn = getComputedStyle(image);
    const frame = getComputedStyle(image.parentElement);
    return [
      image.naturalWidth === 64 && image.naturalHeight === 64 ? '' : \`natural size \${image.naturalWidth}x\${image.naturalHeight}\`,
      width === height && scale >= 1 && Number.isInteger(scale) && Number.isInteger(scale * devicePixelRatio)
        ? '' : \`drawn at \${width}x\${height}\`,
      drawn.imageRendering === (CSS.supports('image-rendering', 'pixelated') ? 'pixelated' : 'crisp-edges') ? '' : \`image-rendering \${drawn.imageRendering}\`,
      drawn.display === 'block' ? '' : \`display \${drawn.display}\`,
      SIDES.every((side) => frame.getPropertyValue(\`border-\${side}-width\`) === '0px') ? '' : 'a border',
      SIDES.every((side) => frame.getPropertyValue(\`padding-\${side}\`) === '8px') ? '' : 'padding not 8px',
      frame.backgroundColor === resolveColor('--osa-bg-subtle') ? '' : \`background \${frame.backgroundColor}\`,
    ].filter(Boolean).map((problem) => \`Professor \${image.dataset.professor}: \${problem}\`);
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
      dimmed: [...document.querySelectorAll('button[aria-disabled="true"]')]
        .filter((button) => getComputedStyle(button).opacity !== '0.48')
        .map(describe),
      professor: [...document.querySelectorAll('img[data-professor]')].flatMap(professorProblems),
      portraits: document.querySelectorAll('img[data-professor]').length,
    }),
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
    /** Scrolls the screen to the newest message and lists what of the side column is out of view. */
    sideOutOfView: (whole) => {
      const main = document.querySelector('main');
      main.scrollTo({ top: main.scrollHeight, behavior: 'instant' });
      const side = document.querySelector('.tutor-side');
      const clips = [main, side].map((element) => element.getBoundingClientRect());
      const isInView = (element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return clips.every((clip) => top >= clip.top - 0.5 && bottom <= clip.bottom + 0.5);
      };
      const pinned = document.querySelector('[data-pinned-topic]');
      return {
        scrolled: main.scrollTop > 0,
        problems: [
          isInView(document.querySelector('img[data-professor]')) ? '' : 'the Professor',
          !whole || pinned === null || isInView(pinned) ? '' : 'the pinned topic',
          !whole || side.scrollHeight <= side.clientHeight + 1 ? '' : 'the side column scrolls by itself',
        ].filter(Boolean),
      };
    },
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
  readonly map: string[];
  readonly ratings: string[];
  readonly risks: string[];
  readonly dimmed: string[];
  readonly professor: string[];
  readonly portraits: number;
}

async function openFreshExercise(app: App): Promise<void> {
  await openFirstExercise(app);
  await app.waitForValue(VERDICT, null);
}

interface View {
  readonly name: string;
  readonly open: (app: App, file: ExportFile) => Promise<void>;
}

async function typeLine(app: App, lines: Record<Locale, string>): Promise<void> {
  await openOrganizer(app);
  const locale = await app.evaluate<Locale>('document.documentElement.lang');
  await typeInto(app, 'quick-add', lines[locale]);
}

const EMPTY_VIEWS: readonly View[] = [
  { name: 'organizer-empty', open: openOrganizer },
  { name: 'tutor-off', open: (app) => openTutor(app, TUTOR_SUBJECT) },
];

const VIEWS: readonly View[] = [
  { name: 'subjects', open: (app) => goTo(app, 'subjects') },
  { name: 'map', open: openMap },
  {
    name: 'map-branch',
    open: async (app) => {
      await openMap(app);
      await app.click('[role="treeitem"][aria-level="2"]');
      await app.click('[data-action="focus"]');
      await app.waitForValue(MAP_READY, 'ready');
    },
  },
  {
    name: 'search',
    open: async (app) => {
      await openMap(app);
      await search(app, 'p');
      await app.waitForValue("document.querySelector('[data-hit-node]') !== null", true);
    },
  },
  { name: 'cover', open: openCover },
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
      await goTo(app, 'subjects');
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
  { name: 'organizer', open: openOrganizer },
  {
    name: 'organizer-preview',
    open: async (app) => {
      await typeLine(app, { pl: 'mikro kolokwium pt 10:00', en: 'stats exam Fri 14:30' });
      await app.waitForValue(`${PREVIEW} !== null`, true);
    },
  },
  {
    name: 'organizer-error',
    open: async (app) => {
      await typeLine(app, { pl: 'mikro kolokwium 31.02 10:00', en: 'stats exam 31 Feb 14:30' });
      await app.click('[data-action="add-entry"]');
      await app.waitForValue(QUICK_ADD, 'rejected');
    },
  },
  {
    name: 'organizer-risk',
    open: async (app) => {
      await openOrganizer(app);
      await app.evaluate(`[...document.querySelectorAll('[data-segments]')].at(-1)
        .scrollIntoView({ block: 'center' })`);
    },
  },
  {
    name: 'organizer-week',
    open: async (app) => {
      await openOrganizer(app);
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
  { name: 'glossary', open: (app) => goTo(app, 'glossary') },
  {
    name: 'data',
    open: async (app) => {
      await goTo(app, 'subjects');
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
];

async function checkLayouts(app: App, file: ExportFile, shown = VIEWS, of = ''): Promise<void> {
  const problems = {
    overflow: [] as string[],
    small: [] as string[],
    faint: [] as string[],
    map: [] as string[],
    ratings: [] as string[],
    risks: [] as string[],
    dimmed: [] as string[],
    professor: [] as string[],
    side: [] as string[],
    ring: [] as string[],
    screenshots: [] as string[],
  };
  let screenshots = 0;
  let focusStops = 0;
  let portraits = 0;
  let scrolledThreads = 0;
  await app.evaluate(INSTALL_AUDIT);

  for (const layout of LAYOUTS) {
    const { width, height, theme, locale } = layout;
    await applyLayout(app, layout);
    for (const { name: view, open } of shown) {
      await open(app, file);
      await settle(app);
      const name = `${view}-${width}x${height}-${theme}-${locale}`;
      const found = await app.evaluate<PageProblems>('window.__audit.findProblems()');
      for (const kind of [
        'overflow',
        'small',
        'faint',
        'map',
        'ratings',
        'risks',
        'dimmed',
        'professor',
      ] as const) {
        problems[kind].push(...found[kind].map((problem) => `${name}: ${problem}`));
      }
      portraits += found.portraits;
      if (found.portraits > 0) {
        // At the minimum size the side column may scroll by itself, but the Professor stays.
        const side = await app.evaluate<{ scrolled: boolean; problems: string[] }>(
          `window.__audit.sideOutOfView(${width !== MIN_WIDTH})`,
        );
        if (side.scrolled) scrolledThreads += 1;
        problems.side.push(...side.problems.map((problem) => `${name}: ${problem} is out of view`));
      }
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

  const views = `${LAYOUTS.length * shown.length} views from ${MIN_WIDTH}x640 to 1440x900`;
  checkAll(`nothing overflows sideways${of}`, views, problems.overflow);
  checkAll(`every control is at least 44x44${of}`, views, problems.small);
  checkAll(`no control is outlined in border-subtle${of}`, views, problems.faint);
  checkAll(`points on the map keep 8px apart and show their whole text${of}`, views, problems.map);
  checkAll(`rating buttons are 56px high and 8px apart${of}`, views, problems.ratings);
  checkAll(`risk bars show 8 countable segments, a glyph and words${of}`, views, problems.risks);
  checkAll(`controls that cannot be used are dimmed${of}`, views, problems.dimmed);
  checkAll(
    `the Professor is drawn in whole pixels on bg-subtle without a border${of}`,
    `${portraits} portraits`,
    problems.professor,
  );
  if (portraits > 0) {
    checkAll(
      `the Professor and the pinned topic stay in view at the bottom of a thread${of}`,
      `${portraits} portraits, ${scrolledThreads} of them beside a scrolled thread`,
      problems.side,
    );
  }
  checkAll(
    `Tab reaches every control and shows the focus ring${of}`,
    `${focusStops} stops in both themes`,
    problems.ring,
  );
  checkAll(
    `screenshots have 1 pixel per CSS pixel${of}`,
    `${screenshots} files`,
    problems.screenshots,
  );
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

async function applyLayout(app: App, { width, height, theme, locale }: Layout): Promise<void> {
  await app.send({ command: 'resize', width, height });
  await app.waitForValue('[innerWidth, innerHeight]', [width, height]);
  await choose(app, 'theme', theme);
  await choose(app, 'locale', locale);
}

/** Waits until fonts and images are in and no transition runs, so measurements and images are final. */
async function settle(app: App): Promise<void> {
  await app.waitForValue(
    `document.fonts.status === 'loaded' &&
      [...document.images].every((image) => image.complete) &&
      document.getAnimations().every((animation) => animation.playState !== 'running')`,
    true,
  );
}

/** Returns the size of the saved image in pixels. */
async function saveScreenshot(app: App, name: string, { width, height }: Layout): Promise<string> {
  const path = join(ARTIFACTS, `${name}.png`);
  const readSize = () => {
    const header = readFileSync(path).subarray(16, 24);
    return `${header.readUInt32BE(0)}x${header.readUInt32BE(4)}`;
  };
  // A scripted click leaves a focus ring that a mouse user would not see.
  await app.evaluate('document.activeElement.blur()');
  await app.send({ command: 'snapshot', path });
  // A Retina display gives two pixels per CSS pixel.
  if (readSize() === `${2 * width}x${2 * height}`) halveImage(path);
  return readSize();
}

/**
 * Averages every 2x2 block of a PNG into one pixel. `sips --resampleHeightWidth` would sharpen across
 * the blocks and draw halos around the Professor's pixels.
 */
function halveImage(path: string): void {
  const bitmap = `${path}.bmp`;
  spawnSync('/usr/bin/sips', ['--setProperty', 'format', 'bmp', path, '--out', bitmap]);
  const source = readFileSync(bitmap);
  const start = source.readUInt32LE(10);
  const width = source.readInt32LE(18);
  const height = source.readInt32LE(22);
  const channels = source.readUInt16LE(28) / 8;
  const stride = Math.ceil((width * channels) / 4) * 4;
  const halfStride = Math.ceil(((width / 2) * channels) / 4) * 4;
  const rows = Math.abs(height) / 2;
  const half = Buffer.alloc(start + halfStride * rows);
  source.copy(half, 0, 0, start);
  half.writeUInt32LE(half.length, 2);
  half.writeInt32LE(width / 2, 18);
  half.writeInt32LE(height / 2, 22);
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
  writeFileSync(bitmap, half);
  spawnSync('/usr/bin/sips', ['--setProperty', 'format', 'png', bitmap, '--out', path]);
  rmSync(bitmap);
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

/** Studies with the real mouse. The app moves focus to what each click opened, which must not show. */
async function clickWithMouse(app: App, { theme, locale }: Layout): Promise<string[]> {
  const problems: string[] = [];
  await openMap(app);
  await goTo(app, 'subjects');
  // The click has to switch the ring off again after the keyboard switched it on.
  await app.send(KEYS.tab);
  for (const { selector, opens } of [
    { selector: 'button[data-subject-id]', opens: '[data-layout="ready"]' },
    { selector: '[data-action="cover"]', opens: '[data-action="reveal"]' },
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
  for (const { section, text, code } of SECTION_KEYS) {
    await app.send({ command: 'key', text, code, mod: true });
    await app.waitForScreen(section);
  }
  check(
    'Command+1 to Command+8 open the eight sections',
    true,
    SECTION_KEYS.map(({ section }) => section).join(', '),
  );

  const countReviews = () => Number(query(REVIEW_COUNT)[0]?.total);
  const before = countReviews();
  await openMap(app);
  const ids = (await readNodes(app)).map(({ id }) => id);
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

  const inOutline = "document.activeElement?.matches('[role=treeitem][aria-selected=true]')";
  await app.evaluate(`document.querySelector('[data-map-node][aria-current]').focus()`);
  await app.send(KEYS.f);
  await app.waitForValue(inOutline, true);
  await app.send(KEYS.escape);
  await app.send(KEYS.z);
  await app.waitForValue(`${COVERED_COUNT} > 0`, true);
  await app.evaluate(`document.querySelector('[data-action="reveal"]').focus()`);
  await app.send(KEYS.escape);
  await app.waitForValue(inOutline, true);
  check('focus moves to the outline when its control goes away', true, 'branch and Cover');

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
  const hints = await app.evaluate<number>("document.querySelectorAll('.map-toolbar kbd').length");
  check(
    'F, Z, Space and 3 do nothing with single-key shortcuts off',
    isWholeMap && covered === 0 && revealed === 0 && reviews() === before && hints === 0,
    `${covered} covered, ${revealed} uncovered, ${reviews() - before} new reviews, ${hints} hints`,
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
  await app.send({ command: 'key', text: '8', code: 28, mod: true });
  await app.waitForScreen('data');
  check('arrows, Escape and Command+8 work with single-key shortcuts off', true, 'all acted');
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

const KEY_5 = { command: 'key', text: '5', code: 23, mod: true } as const;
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

/** Before the screen opens, because it starts to wait for a dropped file at once. */
const RECORD_FILE_REPLIES = `(() => {
  const original = window.fetch;
  window.__fileReplies = [];
  window.fetch = async (input, init) => {
    const response = await original(input, init);
    if (/plugin(?:%3A|:)files/.test(String(input))) {
      const reply = await response.clone().text();
      if (reply !== 'null') window.__fileReplies.push(reply);
    }
    return response;
  };
})()`;

async function giveFile(app: App, { path, by, format }: MaterialFile): Promise<void> {
  if (by === 'drop') {
    await waitFor(
      'the page to take a dropped file',
      () => app.send({ command: 'drop', path }),
      Boolean,
    );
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
  await openMap(app);
  await app.evaluate(RECORD_FILE_REPLIES);
  await app.send(KEY_5);
  await app.waitForScreen('intake');
  const shown = await app.evaluate<object>(`({
    provider: ${dataOf('providerPlace')},
    primary: [...document.querySelectorAll('[data-no-provider] .primary')].map(({ dataset }) => dataset.action),
    alerts: ${ALERT_COUNT},
    gates: ${GATE_STATUSES},
    blocked: ${BLOCKED_ACTIONS},
  })`);
  check(
    'Command+5 opens the material studio, which is calm without a provider and offers one way on',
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

async function checkFileIntake(app: App): Promise<void> {
  for (const file of MATERIAL_FILES) {
    const { format, name, by } = file;
    const replies = await app.evaluate<number>('window.__fileReplies.length');
    await giveFile(app, file);
    await app.waitForValue('window.__fileReplies.length', replies + 1);
    const reply = JSON.parse(await app.evaluate<string>('window.__fileReplies.at(-1)'));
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
    for (const key of [KEYS.f, KEYS.z, KEY_5]) await app.send(key);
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
  await app.send(KEY_5);
  await app.waitForScreen('intake');
  checkAll(
    'typing F, Z and Command+5 in INPUT, TEXTAREA, SELECT and [contenteditable] triggers nothing',
    'and outside of them Z covers the map and Command+5 opens the studio',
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
  await app.send({ command: 'key', text: '2', code: 19, mod: true });
  await app.waitForScreen('review');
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

async function checkSetOfFriend(app: App, file: ExportFile): Promise<void> {
  await applyLayout(app, WALKTHROUGH_LAYOUT);
  const isNew = flashcardRows().length === 0 && savedIntake() === null;
  await goTo(app, 'data');
  await chooseFile(app, 'mindmap-vat.json', JSON.stringify(file));
  await app.waitForValue(IMPORT_STATE, 'ready');
  await app.click('[data-action="confirm-import"]');
  await app.waitForValue(IMPORT_STATE, 'done');
  const database = readDatabase();
  const sets = database.studySubjects.map((row) => toStudySet(row, database));
  const [subject] = database.studySubjects;
  await goTo(app, 'subjects');
  await app.click(`button[data-subject-id="${subject?.id}"]`);
  await app.waitForScreen('map');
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

async function checkIntakeAfterRestart(app: App, saved: Database, cardId: string): Promise<void> {
  const subjectId = String(saved.studySubjects[0]?.id);
  await app.click(`button[data-subject-id="${subjectId}"]`);
  await app.waitForScreen('map');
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
const scrollTo = (app: App, selector: string, block: 'start' | 'end') =>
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
      await goTo(app, 'subjects');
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
    await app.evaluate(INSTALL_AUDIT);
    const center = await app.evaluate<object>(
      `window.__audit.centerOf('[data-action="copy-code"]')`,
    );
    await app.send({ command: 'click', ...center });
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
      await goTo(app, 'subjects');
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
    await runApp('set of a friend', null, (app) => checkSetOfFriend(app, file));
  } finally {
    await github.close();
  }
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
      const chosen = query(TABLES.settings);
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
      await checkTutorOff(app);
      await checkLayouts(app, exported, EMPTY_VIEWS, ' on an empty install');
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
      await checkLayouts(app, exported);
      await checkMouse(app);
      await checkShortcuts(app);
      await checkZoom(app);
      await checkFonts(app);
      await checkCanary(app, requests);
    });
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
      await checkRemoveKey(app);
    });
    checkMockTraffic('the Tutor', mock, requests.slice(trapped));

    await checkIntake(exported, mock, requests);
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
