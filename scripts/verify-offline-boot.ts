/**
 * Drives the real desktop app with the network cut off and checks what a user would see: the first
 * start, recalling a covered map, a review session, numeric exercises, the organizer, a restart,
 * moving all data to an empty install, the AI Tutor against a local mock model, and the layout of
 * every screen. Writes screenshots, the steps of the study loop and the Tutor (walkthrough-*), the
 * exported files and report.json to artifacts/offline-boot/.
 * macOS only.
 *
 * How the network is off without touching the machine's connection:
 * - the app process runs in a kernel sandbox that denies every socket;
 * - WebKit fetches in a separate system process, so its traffic is routed to a local trap that
 *   refuses and records each request. A canary window proves the trap sees WebKit traffic.
 * - WebKit connects to loopback addresses itself, past the trap. The Tutor's mock model listens on
 *   127.0.0.1:47812 for the whole run: the offline runs must send it nothing, and the Tutor runs must
 *   send it all of their requests, and the trap nothing.
 *
 * The Tutor runs save a made-up API key in the login keychain under the verify identifier, enter it
 * only by pasting, never print it, and delete it at the end.
 */
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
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
type Screen =
  | 'subjects'
  | 'map'
  | 'study'
  | 'review'
  | 'exercise'
  | 'tutor'
  | 'organizer'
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

type Section = 'subjects' | 'map' | 'review' | 'tutor' | 'organizer' | 'glossary' | 'data';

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

/** Fills in a text field the way typing does, so that React notices. */
async function typeInto(app: App, action: string, text: string): Promise<void> {
  await waitFor(
    `the field ${action}`,
    () =>
      app.evaluate<boolean>(`(() => {
        const input = document.querySelector('[data-action="${action}"]');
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

  await app.send({ command: 'key', text: '6', code: 22, mod: true });
  await app.waitForScreen('subjects');
  await goTo(app, 'organizer');
  check('Command+6 works while a checkbox has the focus', true, 'data-screen="subjects"');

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
  { section: 'glossary', text: '5', code: 23 },
  { section: 'subjects', text: '6', code: 22 },
  { section: 'data', text: '7', code: 26 },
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

/** What a model would answer, worked out from the request alone: the same body, the same answer. */
function mockAnswer(body: string): MockAnswer {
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
    request.on('end', () => {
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
function placesWithKey(key: string): string[] {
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
      ...files.filter((file) => holdsKey(readFileSync(file, 'latin1'), key)),
      ...tables
        .filter((table) =>
          holdsKey(JSON.stringify(sqlite.prepare(`SELECT * FROM "${table}"`).all()), key),
        )
        .map((table) => `table ${table}`),
    ];
  } finally {
    sqlite.close();
  }
}

/** The verify build stores keys under its own identifier, never under the real app's. */
const KEYCHAIN_ENTRY = ['-s', IDENTIFIER, '-a', KEY_ACCOUNT];

/** By the exit code alone. Without `-g` or `-w` the tool prints no secret, and its output is dropped. */
function isKeyInKeychain(): boolean {
  return (
    spawnSync('/usr/bin/security', ['find-generic-password', ...KEYCHAIN_ENTRY], {
      stdio: 'ignore',
    }).status === 0
  );
}

function deleteKeyFromKeychain(): void {
  spawnSync('/usr/bin/security', ['delete-generic-password', ...KEYCHAIN_ENTRY], {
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
    type === 'password' && isPasted && isCleared && isKeyInKeychain() && leaks.length === 0,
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
    !isKeyInKeychain(),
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

function checkMockTraffic(mock: readonly MockRequest[], trapped: readonly string[]): void {
  const host = `127.0.0.1:${MOCK_PORT}`;
  const elsewhere = mock.filter(
    ({ method, path, host: to }) =>
      !['OPTIONS', 'POST'].includes(method) || path !== MOCK_PATH || to !== host,
  );
  const posts = posted(mock).length;
  checkAll(
    'every request of the Tutor went to the loopback mock and nowhere else',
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
    'Command+1 to Command+7 open the seven sections',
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
  await app.send({ command: 'key', text: '7', code: 26, mod: true });
  await app.waitForScreen('data');
  check('arrows, Escape and Command+7 work with single-key shortcuts off', true, 'all acted');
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
  deleteKeyFromKeychain();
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
    checkMockTraffic(mock, requests.slice(trapped));
  } finally {
    if (isKeyInKeychain()) deleteKeyFromKeychain();
    mockServer.closeAllConnections();
    mockServer.close();
    trap.close();
    writeFileSync(join(ARTIFACTS, 'report.json'), `${JSON.stringify({ checks }, null, 2)}\n`);
  }
  if (checks.some(({ passed }) => !passed)) process.exitCode = 1;
}

await main();
