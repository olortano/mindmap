/**
 * Boots the real desktop app with the network cut off and checks what a user would see.
 * Writes screenshots and report.json to artifacts/offline-boot/. macOS only.
 *
 * How the network is off without touching the machine's connection:
 * - the app process runs in a kernel sandbox that denies every socket;
 * - WebKit fetches in a separate system process, so its traffic is routed to a local trap that
 *   refuses and records each request. A canary window proves the trap sees WebKit traffic.
 */
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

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

type Catalog = Record<string, string>;
const catalog = (locale: string): Catalog =>
  JSON.parse(readFileSync(join(PROJECT, `src/i18n/${locale}.json`), 'utf8'));

const checks: { name: string; passed: boolean; detail: string }[] = [];

function check(name: string, passed: boolean, detail: string): void {
  checks.push({ name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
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

  constructor() {
    this.process = spawn('/usr/bin/sandbox-exec', ['-p', NO_NETWORK, BINARY]);
    this.process.stderr.on('data', (data) => {
      this.stderr += data;
    });
    this.replies = createInterface({ input: this.process.stdout })[Symbol.asyncIterator]();
  }

  async send(command: object): Promise<unknown> {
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

  evaluate(script: string): Promise<unknown> {
    return this.send({ command: 'eval', script });
  }

  async quit(): Promise<number | null> {
    const exited = new Promise<number | null>((resolve) => this.process.once('exit', resolve));
    this.process.stdin.end();
    return Promise.race([exited, sleep(TIMEOUT_MS, null, { ref: false })]);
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

const READ_SCREEN = `({
  database: document.querySelector('[data-database]')?.dataset.database ?? null,
  lang: document.documentElement.lang,
  pressed: document.querySelector('[aria-pressed="true"]')?.lang ?? null,
  text: document.querySelector('main')?.innerText ?? '',
})`;
interface Screen {
  database: string | null;
  lang: string;
  pressed: string | null;
  text: string;
}

async function checkBoot(app: App, requests: string[]): Promise<void> {
  const readScreen = () => app.evaluate(READ_SCREEN) as Promise<Screen | null>;
  const first = await waitFor(
    'the database to open',
    readScreen,
    (screen) => screen?.database === 'ready' || screen?.database === 'error',
  );
  check('database opens', first?.database === 'ready', `UI reports "${first?.database}"`);

  for (const locale of ['pl', 'en'] as const) {
    await app.evaluate(`document.querySelector('button[lang="${locale}"]').click()`);
    const texts = catalog(locale);
    const screen = await waitFor('the language to change', readScreen, (s) => s?.lang === locale);
    const expected = [
      texts['app.tagline'],
      texts['language.label'],
      texts['database.ready']?.replace('{{version}}', '1'),
    ];
    const missing = expected.filter((text) => !text || !screen?.text.includes(text));
    check(
      `${locale} is shown after clicking ${locale.toUpperCase()}`,
      missing.length === 0 && screen?.pressed === locale,
      missing.length === 0
        ? JSON.stringify(texts['app.tagline'])
        : `missing ${missing.join(' | ')}`,
    );
    const screenshot = join(ARTIFACTS, `${locale}.png`);
    await app.send({ command: 'snapshot', path: screenshot });
    console.log(`      screenshot: ${screenshot}`);
    const saved = await waitFor('the language to be saved', readSavedLocale, (s) => s === locale);
    check(`${locale} is saved in SQLite`, saved === locale, `settings.locale = "${saved}"`);
  }

  const errors = (await app.evaluate('window.__pageErrors')) as string[] | null;
  check('no console errors', errors?.length === 0, JSON.stringify(errors));
  check('no network requests', requests.length === 0, `${requests.length} reached the trap`);

  await app.send({ command: 'open', url: `http://${CANARY_HOST}/` });
  await waitFor(
    'the canary request',
    () => requests,
    (all) => all.some((request) => request.includes(CANARY_HOST)),
  );
  check('trap sees WebKit traffic', true, `canary caught: ${requests[0]}`);
}

function readSavedLocale(): string | undefined {
  const sqlite = new DatabaseSync(join(APP_DATA, 'mindmap.db'), { readOnly: true });
  try {
    const row = sqlite.prepare("SELECT value FROM settings WHERE key = 'locale'").get();
    return row?.value as string | undefined;
  } finally {
    sqlite.close();
  }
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
  const app = new App();
  try {
    checkSandbox();
    await checkBoot(app, requests);
    const exitCode = await app.quit();
    check('app quits cleanly', exitCode === 0, `exit ${exitCode}`);
    check('no Rust errors', app.stderr === '', JSON.stringify(app.stderr));
  } finally {
    app.process.kill();
    trap.close();
    writeFileSync(join(ARTIFACTS, 'report.json'), `${JSON.stringify({ checks }, null, 2)}\n`);
  }
  if (checks.some(({ passed }) => !passed)) process.exitCode = 1;
}

await main();
