/**
 * Drives the real desktop app with the network cut off and checks what a user would see: the first
 * start, recalling a covered map, a review session, numeric exercises, a restart, moving all data
 * to an empty install, and the layout of every screen. Writes screenshots, the steps of the study
 * loop (walkthrough-*), the exported files and report.json to artifacts/offline-boot/.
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
type Screen = 'subjects' | 'map' | 'study' | 'review' | 'exercise' | 'glossary' | 'data';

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
  };
}

const countRows = ({ settings, subjects, progress, attempts }: Database) =>
  `${subjects.length} subjects, ${progress.length} reviewed cards, ${attempts.length} exercise answers, ${settings.length} settings`;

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

type Section = 'subjects' | 'map' | 'review' | 'glossary' | 'data';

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

/** Fills in the search field the way typing does, so that React notices. */
async function search(app: App, query: string): Promise<void> {
  await waitFor(
    'the search field',
    () =>
      app.evaluate<boolean>(`(() => {
        const input = document.querySelector('[data-action="search"]');
        if (input === null) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(query)});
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

/** Goes back from wherever practice started to the first exercise. */
async function openFirstExercise(app: App): Promise<void> {
  await openExercises(app);
  const isFirst = `(() => {
    const button = document.querySelector('[data-action="previous-exercise"]');
    button.click();
    return button.ariaDisabled === 'true';
  })()`;
  await waitFor('the first exercise', () => app.evaluate<boolean>(isFirst), Boolean);
}

/** The prompt is the only place to read the numbers from, so the result is checked against it. */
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

interface ExportFile {
  readonly schemaVersion: number;
  readonly exportedAt: string;
  readonly settings: Record<string, string>;
  readonly subjects: { readonly id: string }[];
  readonly progress: { fsrs: { stability: number } }[];
  readonly attempts: object[];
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
  again: { command: 'key', text: '1', code: 18 },
  hard: { command: 'key', text: '2', code: 19 },
  good: { command: 'key', text: '3', code: 20 },
  easy: { command: 'key', text: '4', code: 21 },
} as const;
const SECTION_KEYS: readonly { section: Section; text: string; code: number }[] = [
  { section: 'map', text: '2', code: 19 },
  { section: 'review', text: '3', code: 20 },
  { section: 'glossary', text: '4', code: 21 },
  { section: 'data', text: '5', code: 23 },
  { section: 'subjects', text: '1', code: 18 },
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
    schemaVersion: 3,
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
    [empty.progress, empty.attempts, empty.settings].every(({ length }) => length === 0),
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
      dimmed: [...document.querySelectorAll('button[aria-disabled="true"]')]
        .filter((button) => getComputedStyle(button).opacity !== '0.48')
        .map(describe),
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
  readonly dimmed: string[];
}

/** Away and back, so that nothing of the previous view is left. */
async function openFreshExercise(app: App): Promise<void> {
  await openFirstExercise(app);
  await app.waitForValue(VERDICT, null);
}

const VIEWS: readonly { name: string; open: (app: App, file: ExportFile) => Promise<void> }[] = [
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

async function checkLayouts(app: App, file: ExportFile): Promise<void> {
  const problems = {
    overflow: [] as string[],
    small: [] as string[],
    faint: [] as string[],
    map: [] as string[],
    ratings: [] as string[],
    dimmed: [] as string[],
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
    for (const { name: view, open } of VIEWS) {
      await open(app, file);
      await settle(app);
      const name = `${view}-${width}x${height}-${theme}-${locale}`;
      const found = await app.evaluate<PageProblems>('window.__audit.findProblems()');
      for (const kind of ['overflow', 'small', 'faint', 'map', 'ratings', 'dimmed'] as const) {
        problems[kind].push(...found[kind].map((problem) => `${name}: ${problem}`));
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
  // Last, because the pointer stays where it clicked and would show hover colors in the images.
  for (const layout of LAYOUTS.filter(({ width }) => width === 1280)) {
    await applyLayout(app, layout);
    problems.mouse.push(...(await clickWithMouse(app, layout)));
  }

  const views = `${LAYOUTS.length * VIEWS.length} views from ${MIN_WIDTH}x640 to 1440x900`;
  checkAll('nothing overflows sideways', views, problems.overflow);
  checkAll('every control is at least 44x44', views, problems.small);
  checkAll('no control is outlined in border-subtle', views, problems.faint);
  checkAll('points on the map keep 8px apart and show their whole text', views, problems.map);
  checkAll('rating buttons are 56px high and 8px apart', views, problems.ratings);
  checkAll('controls that cannot be used are dimmed', views, problems.dimmed);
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
    'Command+1 to Command+5 open the five sections',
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
  await app.send({ command: 'key', text: '5', code: 23, mod: true });
  await app.waitForScreen('data');
  check('arrows, Escape and Command+5 work with single-key shortcuts off', true, 'all acted');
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
      await openMap(app);
      const nodes = await readNodes(app);
      for (const { setting } of CHOICES) {
        await choose(app, setting, String(chosen.find(({ key }) => key === setting)?.value));
      }
      await checkSingleKeysOff(app);
      return { nodes, exported: await exportTo(app, exportPath) };
    });
    const original = readDatabase();
    checkExport(exported, original);

    await runApp('restart', null, async (app) => {
      await app.send({ command: 'resize', ...WALKTHROUGH_LAYOUT });
      await checkRestart(app, original, nodes);
      await photographStep(app, 'after-restart');
      await checkExerciseAfterRestart(app);
    });
    check(
      'a restart changes nothing in SQLite',
      isDeepStrictEqual(readDatabase(), original),
      countRows(original),
    );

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
      await checkFlashcard(app);
      await checkRestart(app, original, nodes);
      await chooseSingleKeys(app, true);
      await checkCancelledExport(app);
      await checkLayouts(app, exported);
      await checkShortcuts(app);
      await checkZoom(app);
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
