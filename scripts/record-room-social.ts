/**
 * Looma room-social evidence harness.
 *
 * Builds the app, starts LiveKit + Looma, then drives three Chromium
 * participants with synthetic media through the real lobby UI:
 *
 *   Maya + Jonah  -> chat (unread badge, composer rules, Esc), quick reactions
 *                   (palette rules, burst anchoring, 2400ms timer, reduced
 *                   motion), persistent hand raise (tile + roster badges).
 *   Sam           -> late joiner; receives Jonah's raised hand via the
 *                   `hand.state` snapshot without any new `hand.raised` log.
 *   Maya (again)  -> leaves and rejoins; chat history is gone (ephemeral) and
 *                   the rejoin mints a fresh opaque identity.
 *
 * Records Maya + Jonah, combines them side by side, and asserts the in-app
 * Signaling log panel plus the JSONL log. `src/server/livekit-token.ts` must
 * remain untouched: token requests/grants stay identical and carry only the
 * existing `canPublishData` grant.
 *
 * Run with: pnpm record:room-social
 */
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { arch, release } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page, type Video } from 'playwright';
import { REACTION_EMOJIS } from '../src/shared/protocol';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACTS = join(ROOT, 'artifacts', 'room-social');
const RECORDING_DIR = join(ARTIFACTS, 'recording');
const SIGNALING_DIR = join(ARTIFACTS, 'signaling');
const SCREENSHOTS_DIR = join(ARTIFACTS, 'screenshots');

const LIVEKIT_LOG = join(SIGNALING_DIR, 'livekit-server.log');
const APP_EVENTS = join(SIGNALING_DIR, 'app-events.jsonl');
const APP_SERVER_LOG = join(SIGNALING_DIR, 'app-server.log');
const RUN_SUMMARY = join(ARTIFACTS, 'run-summary.json');
const MAYA_VIDEO = join(RECORDING_DIR, 'maya.webm');
const JONAH_VIDEO = join(RECORDING_DIR, 'jonah.webm');
const SOCIAL_MP4 = join(RECORDING_DIR, 'room-social.mp4');
const POSTER_PNG = join(RECORDING_DIR, 'poster.png');

const LIVEKIT_BIN = join(ROOT, '.tools', process.platform === 'win32' ? 'livekit-server.exe' : 'livekit-server');
const APP_PORT = 3001;
const LIVEKIT_PORT = 7880;
const LIVEKIT_URL = `ws://127.0.0.1:${LIVEKIT_PORT}`;
const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
const ROOM = 'looma-demo';
const VIEWPORT = { width: 1440, height: 900 } as const;
const VIDEO_END = { width: 1920, height: 600 } as const;

const BUDGET = {
  connectMs: 30_000,
  mediaMs: 30_000,
  uiMs: 12_000,
  socialMs: 10_000,
  handReplayMs: 8_000,
} as const;

const CHAT = {
  m1: 'Morning! Can everyone see the deck?',
  m2: 'Crystal clear. Starting on slide 4.',
  m3: 'One sec, raising my hand ✋',
  m4: 'Can you see my hand up?',
} as const;

// ---------------------------------------------------------------------------
// Bookkeeping
// ---------------------------------------------------------------------------

interface Assertion {
  name: string;
  pass: boolean;
  measured: unknown;
  detail?: string;
}

const assertions: Assertion[] = [];
const screenshots: string[] = [];
const identities = { maya: '', jonah: '', sam: '', mayaRejoined: '' };
const evidence: Record<string, unknown> = {};
let flowError: string | null = null;

function check(name: string, pass: boolean, measured: unknown = null, detail?: string): boolean {
  const entry: Assertion = { name, pass: Boolean(pass), measured, ...(detail ? { detail } : {}) };
  assertions.push(entry);
  const printable = measured === null || measured === undefined ? '' : ` ${truncate(JSON.stringify(measured), 200)}`;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${printable}${detail && !pass ? ` — ${detail}` : ''}`);
  return Boolean(pass);
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

const sleep = (ms: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, ms));

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs: number,
  label: string,
  intervalMs = 100,
): Promise<T> {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${lastError ? ` (${lastError})` : ''}`);
}

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function canConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolveConnect) => {
    const socket = connect({ host, port });
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolveConnect(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function runVersion(command: string, args: string[]): string {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) return 'unknown';
  return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split(/\r?\n/)[0] ?? 'unknown';
}

function gitInfo(): { commit: string; dirty: boolean } {
  const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
  return {
    commit: (sha.stdout ?? '').trim() || 'unknown',
    dirty: (status.stdout ?? '').trim().length > 0,
  };
}

function readJsonl(path: string): Array<Record<string, unknown>> {
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, 'utf8');
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function countJsonlTypes(type: string): number {
  try {
    return readJsonl(APP_EVENTS).filter((event) => String(event.type ?? '') === type).length;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Process helpers
// ---------------------------------------------------------------------------

let livekitProc: ChildProcess | undefined;
let appProc: ChildProcess | undefined;

function spawnToLog(command: string, args: string[], logPath: string, options: SpawnOptions): ChildProcess {
  const fd = openSync(logPath, 'a');
  let closed = false;
  const closeFd = () => {
    if (closed) return;
    closed = true;
    try {
      closeSync(fd);
    } catch {
      // The OS may already have released the descriptor.
    }
  };
  const child = spawn(command, args, { ...options, stdio: ['ignore', fd, fd] });
  child.once('exit', closeFd);
  child.once('error', (error) => {
    closeFd();
    console.error(`[social] failed to start ${command}: ${error.message}`);
  });
  return child;
}

async function stopProcess(child: ChildProcess | undefined, label: string): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<boolean>((resolveExit) => {
    child.once('exit', () => resolveExit(true));
  });
  child.kill();
  const didExit = await Promise.race([exited, sleep(4000).then(() => false)]);
  if (didExit) return;
  console.warn(`[social] ${label} did not exit after kill; forcing it down`);
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGKILL');
  }
  await Promise.race([exited, sleep(1500)]);
}

async function stopServers(): Promise<void> {
  await Promise.all([stopProcess(appProc, 'app server'), stopProcess(livekitProc, 'LiveKit server')]);
  appProc = undefined;
  livekitProc = undefined;
  await sleep(200);
}

function tailFile(path: string, lines = 12): string {
  try {
    return readFileSync(path, 'utf8').trim().split(/\r?\n/).slice(-lines).join('\n');
  } catch {
    return '(log file missing)';
  }
}
// ---------------------------------------------------------------------------
// Browser helpers
// ---------------------------------------------------------------------------

let browser: Browser | undefined;
let mayaContext: BrowserContext | undefined;
let jonahContext: BrowserContext | undefined;
let samContext: BrowserContext | undefined;
let mayaPage: Page | undefined;
let jonahPage: Page | undefined;
let samPage: Page | undefined;
let mayaVideo: Video | undefined;
let jonahVideo: Video | undefined;
let videosSaved = false;

async function launchBrowser(): Promise<Browser> {
  const args = [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ];
  try {
    return await chromium.launch({ headless: true, args });
  } catch (bundledError) {
    console.warn(
      `[social] bundled Chromium did not launch (${errorText(bundledError).split('\n')[0]}); trying system Chrome`,
    );
    return await chromium.launch({ headless: true, channel: 'chrome', args });
  }
}

async function makeContext(role: 'maya' | 'jonah' | 'sam', record: boolean): Promise<BrowserContext> {
  if (!browser) throw new Error('Browser is not running');
  const options = {
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    ...(record
      ? { recordVideo: { dir: join(RECORDING_DIR, `raw-${role}`), size: VIEWPORT } }
      : {}),
  };
  const context = await browser.newContext(options);
  // tsx compiles named functions with esbuild keepNames, which injects
  // `__name(fn, "fn")` into evaluated callbacks. Provide the helper in pages.
  await context.addInitScript('globalThis.__name = globalThis.__name || ((value) => value);');
  await context.grantPermissions(['camera', 'microphone'], { origin: BASE_URL });
  return context;
}

function wirePage(page: Page, label: string): void {
  page.on('pageerror', (error) => console.warn(`[social] page ${label} error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') console.warn(`[social] page ${label} console.error: ${message.text()}`);
  });
}

async function finalizeBrowser(): Promise<void> {
  const saves: Promise<void>[] = [];
  if (!videosSaved) {
    videosSaved = true;
    for (const [video, target, label] of [
      [mayaVideo, MAYA_VIDEO, 'Maya'],
      [jonahVideo, JONAH_VIDEO, 'Jonah'],
    ] as const) {
      if (!video) continue;
      saves.push(
        video
          .saveAs(target)
          .then(() => console.log(`[social] saved ${label} recording -> ${target}`))
          .catch((error) => console.warn(`[social] could not save ${label} recording: ${errorText(error)}`)),
      );
    }
  }
  for (const context of [mayaContext, jonahContext, samContext]) {
    if (context) await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
  mayaContext = undefined;
  jonahContext = undefined;
  samContext = undefined;
  mayaPage = undefined;
  jonahPage = undefined;
  samPage = undefined;
  browser = undefined;
  await Promise.all(saves);
}

async function shot(page: Page, filename: string): Promise<void> {
  const target = join(SCREENSHOTS_DIR, filename);
  await page.screenshot({ path: target, fullPage: false });
  screenshots.push(target);
  console.log(`[social] screenshot ${filename}`);
}

async function waitFonts(page: Page): Promise<void> {
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
}

async function waitConnected(page: Page, label: string): Promise<void> {
  await waitFor(
    async () => (await page.getByTestId('connection-state').getAttribute('data-state')) === 'connected',
    BUDGET.connectMs,
    `${label} connection state "connected"`,
    150,
  );
}

async function waitHydrated(page: Page): Promise<void> {
  // Wait until React has hydrated the lobby so the submit button runs the
  // client handler instead of falling back to a native form navigation.
  await page.waitForFunction(
    () => {
      const button = document.querySelector('[data-testid="lobby-join"]');
      return Boolean(button && Object.keys(button).some((key) => key.startsWith('__react')));
    },
    undefined,
    { timeout: 10_000 },
  );
}

async function joinFromLobby(page: Page, name: string, useQueryPrefill: boolean): Promise<void> {
  await page.goto(useQueryPrefill ? `${BASE_URL}/?room=${ROOM}` : BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('lobby-room').waitFor({ state: 'visible', timeout: 10_000 });
  await waitHydrated(page);
  await waitFonts(page);
  if (!useQueryPrefill) await page.getByTestId('lobby-room').fill(ROOM);
  await page.getByTestId('lobby-name').fill(name);
  await sleep(250);
  await page.getByTestId('lobby-join').click();
  await waitConnected(page, name);
}

async function waitRemoteVideo(page: Page, remoteName: string): Promise<void> {
  const selector = `[data-testid="remote-tile"][data-name="${remoteName}"] [data-testid="remote-video"]`;
  await page.waitForFunction(
    (sel) => {
      const video = document.querySelector(sel as string) as HTMLVideoElement | null;
      return Boolean(video && video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2 && !video.paused);
    },
    selector,
    { timeout: BUDGET.mediaMs },
  );
}

// ---------------------------------------------------------------------------
// Page probes
// ---------------------------------------------------------------------------

interface RectProbe {
  x: number;
  y: number;
  w: number;
  h: number;
}

async function rosterSnapshot(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="roster-panel"]') as HTMLElement | null;
    const log = document.querySelector('[data-testid="log-panel"]') as HTMLElement | null;
    const rail = document.querySelector('[data-testid="right-rail"]') as HTMLElement | null;
    const panelRect = panel?.getBoundingClientRect();
    const logRect = log?.getBoundingClientRect();
    const entries = Array.from(document.querySelectorAll('[data-testid="roster-entry"]')).map((entry) => ({
      identity: entry.getAttribute('data-identity'),
      name: entry.getAttribute('data-name'),
      local: entry.getAttribute('data-local') === 'true',
      handRaised: entry.getAttribute('data-hand-raised') === 'true',
      micMuted: entry.getAttribute('data-mic-muted') === 'true',
      text: (entry.textContent ?? '').replace(/\s+/g, ' ').trim(),
      hasHandBadge: Boolean(entry.querySelector('[data-testid="roster-hand-badge"]')),
    }));
    return {
      present: Boolean(panel && panelRect && panelRect.width > 100 && panelRect.height > 50),
      inRightRail: Boolean(panel && rail && rail.contains(panel)),
      logInRightRail: Boolean(log && rail && rail.contains(log)),
      logPresent: Boolean(log && logRect && logRect.width > 100 && logRect.height > 80),
      rosterAboveLog: Boolean(panelRect && logRect && panelRect.bottom <= logRect.top + 1),
      countLabel: document.querySelector('[data-testid="roster-count"]')?.textContent?.trim() ?? '',
      rect: panelRect
        ? { x: Math.round(panelRect.x), y: Math.round(panelRect.y), w: Math.round(panelRect.width), h: Math.round(panelRect.height) }
        : null,
      logRect: logRect
        ? { x: Math.round(logRect.x), y: Math.round(logRect.y), w: Math.round(logRect.width), h: Math.round(logRect.height) }
        : null,
      entries,
    };
  });
}

async function chatSnapshot(page: Page) {
  return page.evaluate(() => {
    const drawer = document.querySelector('[data-testid="chat-drawer"]') as HTMLElement | null;
    const drawerRect = drawer?.getBoundingClientRect();
    const badge = document.querySelector('[data-testid="chat-unread-badge"]');
    const empty = document.querySelector('[data-testid="chat-empty"]') as HTMLElement | null;
    const input = document.querySelector('[data-testid="chat-input"]') as HTMLInputElement | null;
    const toggle = document.querySelector('[data-testid="chat-toggle-button"]') as HTMLElement | null;
    const messages = Array.from(document.querySelectorAll('[data-testid="chat-message"]')).map((el) => ({
      id: el.getAttribute('data-chat-id'),
      identity: el.getAttribute('data-identity'),
      own: el.getAttribute('data-own') === 'true',
      text: (el.querySelector('[data-testid="chat-bubble"]')?.textContent ?? '').trim(),
      meta: (el.querySelector('[data-testid="chat-meta"]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    }));
    return {
      open: Boolean(drawer && drawerRect && drawerRect.width > 100 && drawerRect.height > 100),
      present: Boolean(drawer),
      rect: drawerRect
        ? { x: Math.round(drawerRect.x), y: Math.round(drawerRect.y), w: Math.round(drawerRect.width), h: Math.round(drawerRect.height) }
        : null,
      badge: badge ? (badge.textContent ?? '').trim() : null,
      emptyText: empty ? (empty.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
      inputValue: input?.value ?? null,
      inputFocused: Boolean(input && document.activeElement === input),
      inputMaxLength: input?.getAttribute('maxlength') ?? null,
      inputType: input?.type ?? null,
      messages,
      dayChip: (document.querySelector('[data-testid="chat-day-chip"]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      toggleState: toggle?.getAttribute('data-state') ?? null,
      toggleLabel: toggle?.getAttribute('aria-label') ?? null,
      cardTitle: drawer ? (drawer.querySelector('h2')?.textContent ?? '').trim() : null,
      sendDisabled: (document.querySelector('[data-testid="chat-send"]') as HTMLButtonElement | null)?.disabled ?? null,
    };
  });
}

async function layoutSnapshot(page: Page) {
  return page.evaluate(() => {
    const rectOf = (selector: string) => {
      const el = document.querySelector(selector) as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const dock = document.querySelector('[data-testid="controls-dock"]') as HTMLElement | null;
    const dockRect = dock?.getBoundingClientRect();
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      verticalOverflow: document.documentElement.scrollHeight > window.innerHeight + 1,
      stage: rectOf('section[aria-label="Video stage"]'),
      drawer: rectOf('[data-testid="chat-drawer"]'),
      localTile: rectOf('[data-testid="local-tile"]'),
      rail: rectOf('[data-testid="right-rail"]'),
      roster: rectOf('[data-testid="roster-panel"]'),
      log: rectOf('[data-testid="log-panel"]'),
      dock: dockRect
        ? { x: Math.round(dockRect.x), y: Math.round(dockRect.y), w: Math.round(dockRect.width), h: Math.round(dockRect.height) }
        : null,
      dockButtons: Array.from(dock?.querySelectorAll('button') ?? []).map((button) => ({
        testId: button.getAttribute('data-testid'),
        text: (button.innerText ?? '').replace(/\s+/g, ' ').trim(),
        ariaLabel: button.getAttribute('aria-label'),
        disabled: button.disabled,
      })),
    };
  });
}

async function handSnapshot(page: Page) {
  return page.evaluate(() => {
    const button = document.querySelector('[data-testid="hand-button"]') as HTMLElement | null;
    const localTile = document.querySelector('[data-testid="local-tile"]') as HTMLElement | null;
    const remotes = Array.from(document.querySelectorAll('[data-testid="remote-tile"]')).map((tile) => ({
      identity: tile.getAttribute('data-identity'),
      name: tile.getAttribute('data-name'),
      handRaised: tile.getAttribute('data-hand-raised') === 'true',
      badge: (tile.querySelector('[data-testid="remote-hand-badge"]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    }));
    return {
      buttonText: button ? (button.innerText ?? '').replace(/\s+/g, ' ').trim() : '',
      buttonState: button?.getAttribute('data-state') ?? null,
      buttonPressed: button?.getAttribute('aria-pressed') ?? null,
      buttonDisabled: button instanceof HTMLButtonElement ? button.disabled : null,
      local: {
        handRaised: localTile?.getAttribute('data-hand-raised') === 'true',
        badge: (localTile?.querySelector('[data-testid="local-hand-badge"]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      },
      remotes,
      remoteTileCount: remotes.length,
    };
  });
}

interface BurstProbe {
  id: string | null;
  emoji: string | null;
  identity: string | null;
  own: boolean;
  caption: string;
  center: { x: number; y: number } | null;
  rect: RectProbe | null;
  tileRect: RectProbe | null;
  animationName: string;
  emojiAnimationName: string | null;
  opacity: number;
}

async function reactionSnapshot(page: Page) {
  return page.evaluate(() => {
    const palette = document.querySelector('[data-testid="reaction-palette"]') as HTMLElement | null;
    const paletteRect = palette?.getBoundingClientRect();
    const dock = document.querySelector('[data-testid="controls-dock"]') as HTMLElement | null;
    const dockRect = dock?.getBoundingClientRect();
    const stage = document.querySelector('section[aria-label="Video stage"]') as HTMLElement | null;
    const stageRect = stage?.getBoundingClientRect();
    const paletteButtons = Array.from(document.querySelectorAll('[data-testid="reaction-button"]')).map((button) => ({
      emoji: button.getAttribute('data-emoji'),
      label: button.getAttribute('aria-label'),
    }));
    const bursts = Array.from(document.querySelectorAll('[data-testid="reaction-burst"]')).map((el) => {
      const rect = el.getBoundingClientRect();
      const emojiEl = el.querySelector('.reaction-burst-emoji') as HTMLElement | null;
      const emojiStyle = emojiEl ? getComputedStyle(emojiEl) : null;
      const style = getComputedStyle(el);
      const identity = el.getAttribute('data-identity');
      const own = el.getAttribute('data-own') === 'true';
      const selector = own
        ? '[data-testid="local-tile"]'
        : `[data-testid="remote-tile"][data-identity="${identity}"]`;
      const tile = stage?.querySelector(selector) as HTMLElement | null;
      const tileRect = tile?.getBoundingClientRect() ?? null;
      return {
        id: el.getAttribute('data-reaction-id'),
        emoji: el.getAttribute('data-emoji'),
        identity,
        own,
        caption: (el.querySelector('[data-testid="reaction-caption"]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        center: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
        tileRect: tileRect
          ? { x: Math.round(tileRect.x), y: Math.round(tileRect.y), w: Math.round(tileRect.width), h: Math.round(tileRect.height) }
          : null,
        animationName: style.animationName,
        emojiAnimationName: emojiStyle?.animationName ?? null,
        opacity: Number(style.opacity),
      };
    });
    const reactButton = document.querySelector('[data-testid="react-button"]');
    return {
      paletteOpen: Boolean(palette && paletteRect && paletteRect.width > 100),
      paletteAboveDock: Boolean(paletteRect && dockRect && paletteRect.bottom <= dockRect.top + 1),
      paletteRect: paletteRect
        ? { x: Math.round(paletteRect.x), y: Math.round(paletteRect.y), w: Math.round(paletteRect.width), h: Math.round(paletteRect.height) }
        : null,
      paletteButtons,
      toggleState: reactButton?.getAttribute('data-state') ?? null,
      togglePressed: reactButton?.getAttribute('aria-pressed') ?? null,
      bursts,
      stageRect: stageRect
        ? { x: Math.round(stageRect.x), y: Math.round(stageRect.y), w: Math.round(stageRect.width), h: Math.round(stageRect.height) }
        : null,
    };
  });
}

async function logSnapshot(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="log-panel"]') as HTMLElement | null;
    const panelRect = panel?.getBoundingClientRect();
    const entries = Array.from(document.querySelectorAll('[data-testid="log-entry"]')).map((entry) => ({
      type: entry.getAttribute('data-event-type') ?? '',
      actor: entry.getAttribute('data-actor') ?? '',
      text: (entry.textContent ?? '').replace(/\s+/g, ' ').trim(),
    }));
    return {
      present: Boolean(panel && panelRect && panelRect.width > 50 && panelRect.height > 50),
      rect: panelRect
        ? { x: Math.round(panelRect.x), y: Math.round(panelRect.y), w: Math.round(panelRect.width), h: Math.round(panelRect.height) }
        : null,
      total: entries.length,
      allTypes: entries.map((entry) => entry.type),
      entries,
      countLabel: document.querySelector('[data-testid="log-count"]')?.textContent?.trim() ?? '',
    };
  });
}

type LogSnapshot = Awaited<ReturnType<typeof logSnapshot>>;

interface ReactionTimerProbe {
  aliveAt1700: boolean;
  removedAtMs: number | null;
}

/**
 * Installs an in-page poll (call before firing a reaction) that starts its
 * clock when the burst first appears in the DOM, records whether it is still
 * mounted ~1.7s later, and records the measured DOM lifetime when the 2400ms
 * timer removes it. Measuring in the page keeps the result independent of
 * click/screenshot latency in Node.
 */
async function startReactionTimerProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as {
      __socialReactionTimer?: {
        firstSeenAt: number | null;
        aliveAt1700: boolean | null;
        lifetimeMs: number | null;
      };
      __socialReactionTimerHandle?: number;
    };
    if (win.__socialReactionTimerHandle) window.clearInterval(win.__socialReactionTimerHandle);
    const state = { firstSeenAt: null as number | null, aliveAt1700: null as boolean | null, lifetimeMs: null as number | null };
    win.__socialReactionTimer = state;
    const timer = window.setInterval(() => {
      const count = document.querySelectorAll('[data-testid="reaction-burst"]').length;
      if (state.firstSeenAt === null) {
        if (count > 0) state.firstSeenAt = performance.now();
        return;
      }
      const elapsed = performance.now() - state.firstSeenAt;
      if (state.aliveAt1700 === null && elapsed >= 1600) state.aliveAt1700 = count > 0;
      if (state.lifetimeMs === null && state.aliveAt1700 !== null && count === 0) {
        state.lifetimeMs = elapsed;
        window.clearInterval(timer);
      }
    }, 20);
    win.__socialReactionTimerHandle = timer;
  });
}

async function readReactionTimerProbe(page: Page): Promise<ReactionTimerProbe> {
  const raw = await page.evaluate(() => {
    const state = (
      window as unknown as {
        __socialReactionTimer?: { aliveAt1700: boolean | null; lifetimeMs: number | null };
      }
    ).__socialReactionTimer;
    return state ? { aliveAt1700: state.aliveAt1700, lifetimeMs: state.lifetimeMs } : null;
  });
  return {
    aliveAt1700: raw?.aliveAt1700 === true,
    removedAtMs: raw?.lifetimeMs === null || raw?.lifetimeMs === undefined ? null : Math.round(raw.lifetimeMs),
  };
}

function socialLogEntries(log: LogSnapshot) {
  return log.entries.filter((entry) => {
    const [family] = entry.type.split('.');
    return family === 'chat' || family === 'reaction' || family === 'hand';
  });
}

function socialLogKinds(log: LogSnapshot, type: string) {
  return socialLogEntries(log).filter((entry) => entry.type === type);
}

function anchorCheck(burst: BurstProbe | undefined, own: boolean) {
  if (!burst || !burst.tileRect || !burst.center) {
    return { ok: false, reason: 'missing burst or anchor tile', burst: burst ?? null, own };
  }
  const expectedX = burst.tileRect.x + burst.tileRect.w / 2;
  const expectedY = burst.tileRect.y + burst.tileRect.h * 0.34;
  const dx = burst.center.x - expectedX;
  const dy = burst.center.y - expectedY;
  return {
    ok: Math.abs(dx) <= 8 && dy >= -80 && dy <= 24,
    dx: Math.round(dx * 10) / 10,
    dy: Math.round(dy * 10) / 10,
    expectedX: Math.round(expectedX),
    expectedY: Math.round(expectedY),
    center: { x: Math.round(burst.center.x), y: Math.round(burst.center.y) },
    tileRect: burst.tileRect,
    own,
  };
}
// ---------------------------------------------------------------------------
// Scenario
// ---------------------------------------------------------------------------

async function runScenario(): Promise<void> {
  browser = await launchBrowser();
  mayaContext = await makeContext('maya', true);
  jonahContext = await makeContext('jonah', true);
  const tabMaya = await mayaContext.newPage();
  const tabJonah = await jonahContext.newPage();
  mayaPage = tabMaya;
  jonahPage = tabJonah;
  mayaVideo = tabMaya.video() ?? undefined;
  jonahVideo = tabJonah.video() ?? undefined;
  wirePage(tabMaya, 'Maya');
  wirePage(tabJonah, 'Jonah');

  // ---- Join Maya + Jonah -------------------------------------------------
  await joinFromLobby(tabMaya, 'Maya', false);
  await joinFromLobby(tabJonah, 'Jonah', true);
  for (const [label, page, remoteName] of [
    ['Maya', tabMaya, 'Jonah'],
    ['Jonah', tabJonah, 'Maya'],
  ] as const) {
    await waitFor(
      async () => (await page.locator('[data-testid="remote-tile"]').count()) === 1,
      BUDGET.uiMs,
      `${label} sees one remote tile`,
    );
    await waitFor(
      async () =>
        (await page.getByTestId('participant-count').innerText()).replace(/\s+/g, ' ').trim() === '2 in room',
      BUDGET.uiMs,
      `${label} participant count 2`,
    );
    await waitRemoteVideo(page, remoteName);
  }

  identities.maya = (await tabMaya.getByTestId('local-tile').getAttribute('data-identity')) ?? '';
  identities.jonah = (await tabJonah.getByTestId('local-tile').getAttribute('data-identity')) ?? '';
  const identityPattern = /^p_[0-9a-f]{16}$/;
  check(
    'join.both-connected-opaque-identities',
    identityPattern.test(identities.maya) && identityPattern.test(identities.jonah) && identities.maya !== identities.jonah,
    { maya: identities.maya, jonah: identities.jonah },
  );

  // ---- Roster + right rail -------------------------------------------------
  const rosterMaya0 = await rosterSnapshot(tabMaya);
  const rosterJonah0 = await rosterSnapshot(tabJonah);
  const rosterShape = (snap: typeof rosterMaya0, localName: string, localIdentity: string, remoteName: string, remoteIdentity: string) => {
    const localEntry = snap.entries.find((entry) => entry.identity === localIdentity);
    const remoteEntry = snap.entries.find((entry) => entry.identity === remoteIdentity);
    return (
      snap.present &&
      snap.inRightRail &&
      snap.logInRightRail &&
      snap.logPresent &&
      snap.rosterAboveLog &&
      snap.countLabel === '2 people' &&
      snap.entries.length === 2 &&
      Boolean(localEntry && localEntry.local && localEntry.name === localName && localEntry.text.includes('You') && localEntry.text.includes('Mic live') && !localEntry.handRaised && !localEntry.hasHandBadge) &&
      Boolean(remoteEntry && !remoteEntry.local && remoteEntry.name === remoteName && remoteEntry.text.includes(remoteName) && remoteEntry.text.includes('Mic live') && !remoteEntry.handRaised && !remoteEntry.hasHandBadge)
    );
  };
  check(
    'roster.two-people-panel-above-log',
    rosterShape(rosterMaya0, 'Maya', identities.maya, 'Jonah', identities.jonah) &&
      rosterShape(rosterJonah0, 'Jonah', identities.jonah, 'Maya', identities.maya),
    {
      maya: { count: rosterMaya0.countLabel, entries: rosterMaya0.entries, aboveLog: rosterMaya0.rosterAboveLog },
      jonah: { count: rosterJonah0.countLabel, entries: rosterJonah0.entries, aboveLog: rosterJonah0.rosterAboveLog },
    },
  );

  const layoutMaya0 = await layoutSnapshot(tabMaya);
  const layoutJonah0 = await layoutSnapshot(tabJonah);
  check(
    'layout.two-person-room-fits-viewport',
    !layoutMaya0.horizontalOverflow &&
      !layoutMaya0.verticalOverflow &&
      !layoutJonah0.horizontalOverflow &&
      !layoutJonah0.verticalOverflow &&
      Boolean(layoutMaya0.stage && layoutMaya0.rail && layoutMaya0.stage.x + layoutMaya0.stage.w <= layoutMaya0.rail.x) &&
      Boolean(layoutMaya0.localTile && layoutMaya0.rail && layoutMaya0.localTile.x + layoutMaya0.localTile.w <= layoutMaya0.rail.x + 1),
    {
      viewport: layoutMaya0.viewport,
      overflow: { mayaH: layoutMaya0.horizontalOverflow, mayaV: layoutMaya0.verticalOverflow, jonahH: layoutJonah0.horizontalOverflow, jonahV: layoutJonah0.verticalOverflow },
      stage: layoutMaya0.stage,
      rail: layoutMaya0.rail,
      localTile: layoutMaya0.localTile,
    },
  );
  check(
    'layout.dock-has-chat-react-hand-buttons',
    ['chat-toggle-button', 'react-button', 'hand-button', 'mute-button', 'camera-button', 'share-button', 'leave-button'].every(
      (id) => layoutMaya0.dockButtons.some((button) => button.testId === id && !button.disabled),
    ) &&
      layoutMaya0.dockButtons.find((button) => button.testId === 'chat-toggle-button')?.text === 'Chat' &&
      layoutMaya0.dockButtons.find((button) => button.testId === 'react-button')?.text === 'React' &&
      layoutMaya0.dockButtons.find((button) => button.testId === 'hand-button')?.text === 'Raise hand',
    layoutMaya0.dockButtons.map((button) => ({ id: button.testId, text: button.text, label: button.ariaLabel })),
  );

  const chatMayaInit = await chatSnapshot(tabMaya);
  const chatJonahInit = await chatSnapshot(tabJonah);
  check(
    'chat.initially-closed-no-unread',
    !chatMayaInit.open &&
      !chatJonahInit.open &&
      chatMayaInit.toggleState === 'closed' &&
      chatJonahInit.toggleState === 'closed' &&
      chatMayaInit.badge === null &&
      chatJonahInit.badge === null,
    { maya: { open: chatMayaInit.open, toggle: chatMayaInit.toggleState, badge: chatMayaInit.badge }, jonah: { open: chatJonahInit.open, toggle: chatJonahInit.toggleState, badge: chatJonahInit.badge } },
  );

  await shot(tabMaya, '01-maya-roster.png');
  await shot(tabJonah, '02-jonah-roster.png');

  // ---- Chat: empty state, composer rules, unread badge, Esc ---------------
  await tabMaya.getByTestId('chat-toggle-button').click();
  await waitFor(async () => (await chatSnapshot(tabMaya)).open, BUDGET.uiMs, 'Maya chat drawer opens');
  const chatEmpty = await chatSnapshot(tabMaya);
  check(
    'chat.empty-state-and-input-rules',
    chatEmpty.open &&
      chatEmpty.cardTitle === 'Room chat' &&
      chatEmpty.toggleState === 'open' &&
      Boolean(chatEmpty.emptyText && chatEmpty.emptyText.includes('No messages yet') && chatEmpty.emptyText.includes('Say hello to everyone in the room.')) &&
      chatEmpty.messages.length === 0 &&
      chatEmpty.inputFocused &&
      chatEmpty.inputType === 'text' &&
      chatEmpty.inputMaxLength === '500' &&
      chatEmpty.sendDisabled === true,
    { title: chatEmpty.cardTitle, empty: chatEmpty.emptyText, focused: chatEmpty.inputFocused, inputType: chatEmpty.inputType, maxLength: chatEmpty.inputMaxLength, sendDisabled: chatEmpty.sendDisabled },
  );

  const layoutDrawer = await layoutSnapshot(tabMaya);
  const drawerGeom = (() => {
    const { stage, drawer, localTile } = layoutDrawer;
    if (!stage || !drawer || !localTile) return { ok: false, stage, drawer, localTile };
    const insideStage = drawer.x >= stage.x && drawer.y >= stage.y && drawer.x + drawer.w <= stage.x + stage.w + 1 && drawer.y + drawer.h <= stage.y + stage.h + 1;
    const widthOk = Math.abs(drawer.w - 356) <= 12;
    const pipGap = drawer.x - (localTile.x + localTile.w);
    return { ok: insideStage && widthOk && pipGap >= 8, insideStage, width: drawer.w, pipGap, stage, drawer, localTile };
  })();
  check('chat.drawer-overlays-stage-and-shifts-pip', drawerGeom.ok, drawerGeom);
  await shot(tabMaya, '03-maya-chat-empty.png');

  // Maya sends the first message with Enter.
  await tabMaya.getByTestId('chat-input').fill(CHAT.m1);
  await tabMaya.getByTestId('chat-input').press('Enter');
  await waitFor(
    async () => {
      const snap = await chatSnapshot(tabMaya);
      return snap.messages.length === 1 && snap.messages[0]?.text === CHAT.m1 ? snap : null;
    },
    BUDGET.uiMs,
    'Maya own chat message',
  );
  const chatMayaOwn = await chatSnapshot(tabMaya);
  const ownMsg = chatMayaOwn.messages[0];
  check(
    'chat.maya.sends-own-message',
    Boolean(ownMsg && ownMsg.own && ownMsg.identity === identities.maya && ownMsg.text === CHAT.m1 && /^You · \d{2}:\d{2}$/.test(ownMsg.meta)) &&
      chatMayaOwn.inputValue === '' &&
      chatMayaOwn.emptyText === null &&
      chatMayaOwn.dayChip.startsWith('Today · ') &&
      chatMayaOwn.toggleState === 'open',
    { ownMsg, dayChip: chatMayaOwn.dayChip, inputValue: chatMayaOwn.inputValue },
  );

  await waitFor(async () => (await chatSnapshot(tabJonah)).badge === '1', BUDGET.uiMs, 'Jonah unread badge 1');
  const chatJonahUnread = await chatSnapshot(tabJonah);
  const jonahToggleLabel = await tabJonah.getByTestId('chat-toggle-button').getAttribute('aria-label');
  check(
    'chat.jonah.unread-badge-1-while-closed',
    !chatJonahUnread.open && chatJonahUnread.toggleState === 'closed' && chatJonahUnread.badge === '1' && Boolean(jonahToggleLabel && jonahToggleLabel.includes('1 unread')),
    { badge: chatJonahUnread.badge, label: jonahToggleLabel, toggle: chatJonahUnread.toggleState },
  );
  await shot(tabJonah, '04-jonah-unread-1.png');

  // Jonah opens the drawer: badge clears and Maya's message is attributed.
  await tabJonah.getByTestId('chat-toggle-button').click();
  await waitFor(async () => {
    const snap = await chatSnapshot(tabJonah);
    return snap.open && snap.messages.length === 1 && snap.badge === null ? snap : null;
  }, BUDGET.uiMs, 'Jonah opens chat and reads Maya message');
  const chatJonahRead = await chatSnapshot(tabJonah);
  const remoteMsg = chatJonahRead.messages[0];
  check(
    'chat.jonah.opens-clears-badge-and-sees-sender-time',
    Boolean(remoteMsg && !remoteMsg.own && remoteMsg.identity === identities.maya && remoteMsg.text === CHAT.m1 && /^Maya · \d{2}:\d{2}$/.test(remoteMsg.meta)) &&
      chatJonahRead.badge === null &&
      chatJonahRead.emptyText === null &&
      chatJonahRead.inputFocused,
    { remoteMsg, badge: chatJonahRead.badge, focused: chatJonahRead.inputFocused },
  );

  // Shift+Enter is ignored; whitespace-only input cannot be sent.
  await tabJonah.getByTestId('chat-input').fill('Draft stays put');
  await tabJonah.getByTestId('chat-input').press('Shift+Enter');
  await sleep(250);
  const afterShiftEnter = await chatSnapshot(tabJonah);
  check(
    'chat.shift-enter-ignored',
    afterShiftEnter.open &&
      afterShiftEnter.messages.length === 1 &&
      afterShiftEnter.inputValue === 'Draft stays put' &&
      afterShiftEnter.toggleState === 'open',
    { messages: afterShiftEnter.messages.length, inputValue: afterShiftEnter.inputValue, open: afterShiftEnter.open },
  );
  await tabJonah.getByTestId('chat-input').fill('   ');
  await tabJonah.getByTestId('chat-input').press('Enter');
  await sleep(250);
  const afterWhitespace = await chatSnapshot(tabJonah);
  check(
    'chat.whitespace-entry-not-sent',
    afterWhitespace.messages.length === 1 && afterWhitespace.sendDisabled === true && afterWhitespace.inputValue === '   ',
    { messages: afterWhitespace.messages.length, sendDisabled: afterWhitespace.sendDisabled },
  );

  // Jonah replies via the send button; Maya sees it live in her open drawer.
  await tabJonah.getByTestId('chat-input').fill(CHAT.m2);
  await tabJonah.getByTestId('chat-send').click();
  await waitFor(async () => {
    const snap = await chatSnapshot(tabMaya);
    return snap.messages.length === 2 && snap.messages[1]?.text === CHAT.m2 ? snap : null;
  }, BUDGET.uiMs, 'Maya sees Jonah reply live');
  const chatMayaReply = await chatSnapshot(tabMaya);
  const chatJonahReply = await chatSnapshot(tabJonah);
  const mayaSeesM2 = chatMayaReply.messages[1];
  const jonahSeesM2 = chatJonahReply.messages[1];
  check(
    'chat.jonah.reply-cross-visible',
    Boolean(mayaSeesM2 && !mayaSeesM2.own && mayaSeesM2.identity === identities.jonah && mayaSeesM2.text === CHAT.m2 && /^Jonah · \d{2}:\d{2}$/.test(mayaSeesM2.meta)) &&
      Boolean(jonahSeesM2 && jonahSeesM2.own && jonahSeesM2.identity === identities.jonah && jonahSeesM2.text === CHAT.m2 && /^You · \d{2}:\d{2}$/.test(jonahSeesM2.meta)) &&
      chatMayaReply.badge === null &&
      chatJonahReply.inputValue === '',
    { mayaSees: mayaSeesM2, jonahSees: jonahSeesM2, mayaBadge: chatMayaReply.badge },
  );

  // Esc closes each drawer.
  await tabJonah.getByTestId('chat-input').press('Escape');
  await tabMaya.getByTestId('chat-input').press('Escape');
  await waitFor(async () => !(await chatSnapshot(tabJonah)).present && !(await chatSnapshot(tabMaya)).present, BUDGET.uiMs, 'Esc closes both chat drawers');
  const afterEscMaya = await chatSnapshot(tabMaya);
  const afterEscJonah = await chatSnapshot(tabJonah);
  check(
    'chat.escape-closes-drawer',
    !afterEscMaya.present && !afterEscJonah.present && afterEscMaya.toggleState === 'closed' && afterEscJonah.toggleState === 'closed',
    { maya: afterEscMaya.toggleState, jonah: afterEscJonah.toggleState, present: { maya: afterEscMaya.present, jonah: afterEscJonah.present } },
  );

  // Jonah sends two messages while Maya's drawer is closed -> unread badge 2.
  await tabJonah.getByTestId('chat-toggle-button').click();
  await waitFor(async () => (await chatSnapshot(tabJonah)).open, BUDGET.uiMs, 'Jonah reopens chat');
  await tabJonah.getByTestId('chat-input').fill(CHAT.m3);
  await tabJonah.getByTestId('chat-input').press('Enter');
  await tabJonah.getByTestId('chat-input').fill(CHAT.m4);
  await tabJonah.getByTestId('chat-input').press('Enter');
  await waitFor(async () => (await chatSnapshot(tabJonah)).messages.length === 4, BUDGET.uiMs, 'Jonah sent m3 + m4');
  await tabJonah.getByTestId('chat-close-button').click();
  await waitFor(async () => !(await chatSnapshot(tabJonah)).present, BUDGET.uiMs, 'Jonah closes chat via close button');
  await waitFor(async () => (await chatSnapshot(tabMaya)).badge === '2', BUDGET.uiMs, 'Maya unread badge 2');
  const chatMayaUnread2 = await chatSnapshot(tabMaya);
  const mayaUnreadLabel = await tabMaya.getByTestId('chat-toggle-button').getAttribute('aria-label');
  check(
    'chat.maya.unread-badge-2',
    !chatMayaUnread2.open && chatMayaUnread2.badge === '2' && Boolean(mayaUnreadLabel && mayaUnreadLabel.includes('2 unread')),
    { badge: chatMayaUnread2.badge, label: mayaUnreadLabel },
  );
  await shot(tabMaya, '05-maya-unread-2.png');

  await tabMaya.getByTestId('chat-toggle-button').click();
  await waitFor(async () => {
    const snap = await chatSnapshot(tabMaya);
    return snap.open && snap.messages.length === 4 && snap.badge === null ? snap : null;
  }, BUDGET.uiMs, 'Maya opens chat and reads full thread');
  const chatThread = await chatSnapshot(tabMaya);
  const expectedTexts = [CHAT.m1, CHAT.m2, CHAT.m3, CHAT.m4];
  const expectedOwn = [true, false, false, false];
  const expectedMetaPrefix = ['You', 'Jonah', 'Jonah', 'Jonah'];
  const threadOk =
    chatThread.messages.length === 4 &&
    chatThread.messages.every((message, index) => {
      const expectedIdentity = expectedOwn[index] ? identities.maya : identities.jonah;
      const meta = message.meta;
      const prefixOk = meta.startsWith(`${expectedMetaPrefix[index]} · `) && /\d{2}:\d{2}$/.test(meta);
      return message.text === expectedTexts[index] && message.own === expectedOwn[index] && message.identity === expectedIdentity && prefixOk;
    });
  check(
    'chat.maya.opens-clears-badge-and-sees-thread',
    threadOk && chatThread.badge === null && chatThread.toggleState === 'open' && chatThread.dayChip.startsWith('Today · '),
    { badge: chatThread.badge, messages: chatThread.messages, dayChip: chatThread.dayChip },
  );
  await shot(tabMaya, '06-maya-chat-thread.png');

  // Chat entries mirrored into both in-app Signaling log panels.
  const logMayaChat = await logSnapshot(tabMaya);
  const logJonahChat = await logSnapshot(tabJonah);
  const chatLogOk = (log: LogSnapshot) => {
    const entries = socialLogKinds(log, 'chat.message');
    const expected: Array<[string, string, string]> = [
      [identities.maya, 'Maya', CHAT.m1],
      [identities.jonah, 'Jonah', CHAT.m2],
      [identities.jonah, 'Jonah', CHAT.m3],
      [identities.jonah, 'Jonah', CHAT.m4],
    ];
    return (
      entries.length === 4 &&
      expected.every(([actor, name, text]) =>
        entries.some((entry) => entry.actor === actor && entry.text.includes(name) && entry.text.includes(text)),
      )
    );
  };
  evidence.chatLogs = { maya: socialLogEntries(logMayaChat), jonah: socialLogEntries(logJonahChat) };
  check(
    'chat.signal-log-panels-mirror-messages',
    logMayaChat.present && logJonahChat.present && chatLogOk(logMayaChat) && chatLogOk(logJonahChat),
    evidence.chatLogs,
  );
  // ---- Hand raise: persistent badge on tile, PiP, roster -------------------
  const handInitMaya = await handSnapshot(tabMaya);
  const handInitJonah = await handSnapshot(tabJonah);
  check(
    'hand.initially-idle',
    handInitJonah.buttonState === 'idle' &&
      handInitJonah.buttonText === 'Raise hand' &&
      handInitJonah.buttonPressed === 'false' &&
      !handInitJonah.local.handRaised &&
      handInitJonah.local.badge === '' &&
      handInitJonah.remotes.every((tile) => !tile.handRaised && tile.badge === '') &&
      handInitMaya.remotes.every((tile) => !tile.handRaised && tile.badge === '') &&
      !handInitMaya.local.handRaised,
    { maya: handInitMaya, jonah: handInitJonah },
  );

  await tabJonah.getByTestId('hand-button').click();
  await waitFor(async () => {
    const snap = await handSnapshot(tabJonah);
    return snap.buttonState === 'raised' && snap.local.handRaised && snap.local.badge === 'Hand raised' ? snap : null;
  }, BUDGET.socialMs, 'Jonah raise hand local echo');
  const handRaisedJonah = await handSnapshot(tabJonah);
  const handRaisedJonahRoster = await rosterSnapshot(tabJonah);
  const jonahOwnRoster = handRaisedJonahRoster.entries.find((entry) => entry.identity === identities.jonah);
  check(
    'hand.jonah.raises-local-badge-and-roster',
    handRaisedJonah.buttonState === 'raised' &&
      handRaisedJonah.buttonText === 'Lower hand' &&
      handRaisedJonah.buttonPressed === 'true' &&
      handRaisedJonah.local.handRaised &&
      handRaisedJonah.local.badge === 'Hand raised' &&
      Boolean(jonahOwnRoster && jonahOwnRoster.local && jonahOwnRoster.handRaised && jonahOwnRoster.hasHandBadge && jonahOwnRoster.text.includes('Hand raised')),
    { hand: handRaisedJonah, ownRoster: jonahOwnRoster },
  );

  await waitFor(async () => {
    const snap = await handSnapshot(tabMaya);
    const remote = snap.remotes.find((tile) => tile.identity === identities.jonah);
    return remote?.handRaised && remote.badge === 'Hand raised' ? snap : null;
  }, BUDGET.socialMs, 'Maya sees Jonah hand raised');
  const handRaisedMaya = await handSnapshot(tabMaya);
  const handRaisedMayaRoster = await rosterSnapshot(tabMaya);
  const mayaSeesJonahRoster = handRaisedMayaRoster.entries.find((entry) => entry.identity === identities.jonah);
  const mayaOwnRoster = handRaisedMayaRoster.entries.find((entry) => entry.identity === identities.maya);
  const jonahRemoteOnMaya = handRaisedMaya.remotes.find((tile) => tile.identity === identities.jonah);
  check(
    'hand.maya.sees-jonah-tile-badge-and-roster-pill',
    Boolean(jonahRemoteOnMaya && jonahRemoteOnMaya.handRaised && jonahRemoteOnMaya.badge === 'Hand raised') &&
      !handRaisedMaya.local.handRaised &&
      handRaisedMaya.local.badge === '' &&
      Boolean(mayaSeesJonahRoster && !mayaSeesJonahRoster.local && mayaSeesJonahRoster.handRaised && mayaSeesJonahRoster.hasHandBadge && mayaSeesJonahRoster.text.includes('Hand raised')) &&
      Boolean(mayaOwnRoster && mayaOwnRoster.local && !mayaOwnRoster.handRaised && !mayaOwnRoster.hasHandBadge) &&
      handRaisedMayaRoster.countLabel === '2 people',
    { remote: jonahRemoteOnMaya, local: handRaisedMaya.local, jonahRoster: mayaSeesJonahRoster, ownRoster: mayaOwnRoster },
  );

  const logMayaHand = await logSnapshot(tabMaya);
  const logJonahHand = await logSnapshot(tabJonah);
  const raisedEntriesMaya = socialLogKinds(logMayaHand, 'hand.raised');
  const raisedEntriesJonah = socialLogKinds(logJonahHand, 'hand.raised');
  check(
    'hand.raise-mirrored-in-signaling-log',
    raisedEntriesMaya.some((entry) => entry.actor === identities.jonah && entry.text.includes('Jonah') && entry.text.includes('raised hand · persistent badge')) &&
      raisedEntriesJonah.some((entry) => entry.actor === identities.jonah && entry.text.includes('Jonah') && entry.text.includes('raised hand · persistent badge')),
    { maya: raisedEntriesMaya, jonah: raisedEntriesJonah },
  );
  await shot(tabMaya, '07-maya-jonah-hand-raised.png');
  await shot(tabJonah, '08-jonah-hand-raised.png');

  // ---- Quick reactions: palette rules, burst anchoring, timer -------------
  await tabJonah.getByTestId('react-button').click();
  await waitFor(async () => (await reactionSnapshot(tabJonah)).paletteOpen, BUDGET.uiMs, 'Jonah palette opens');
  const paletteSnap = await reactionSnapshot(tabJonah);
  const paletteEmojis = paletteSnap.paletteButtons.map((button) => button.emoji);
  check(
    'reaction.palette-allowlist-six-emoji-above-dock',
    paletteSnap.paletteOpen &&
      paletteSnap.paletteAboveDock &&
      paletteSnap.toggleState === 'open' &&
      paletteSnap.togglePressed === 'true' &&
      paletteEmojis.length === REACTION_EMOJIS.length &&
      paletteEmojis.every((emoji, index) => emoji === REACTION_EMOJIS[index]) &&
      paletteSnap.paletteButtons.every((button) => button.label === `React ${button.emoji}`),
    { emojis: paletteEmojis, aboveDock: paletteSnap.paletteAboveDock, rect: paletteSnap.paletteRect },
  );
  await shot(tabJonah, '09-jonah-palette-open.png');

  // Esc closes the palette.
  await tabJonah.keyboard.press('Escape');
  await waitFor(async () => !(await reactionSnapshot(tabJonah)).paletteOpen, BUDGET.uiMs, 'Esc closes palette');
  const afterPaletteEsc = await reactionSnapshot(tabJonah);
  check('reaction.palette-esc-closes', !afterPaletteEsc.paletteOpen && afterPaletteEsc.toggleState === 'closed', { toggle: afterPaletteEsc.toggleState });

  // Outside click closes the palette.
  await tabJonah.getByTestId('react-button').click();
  await waitFor(async () => (await reactionSnapshot(tabJonah)).paletteOpen, BUDGET.uiMs, 'palette reopens for outside-click test');
  await tabJonah.mouse.click(60, 30);
  await waitFor(async () => !(await reactionSnapshot(tabJonah)).paletteOpen, BUDGET.uiMs, 'outside click closes palette');
  const afterOutsideClick = await reactionSnapshot(tabJonah);
  check('reaction.palette-outside-click-closes', !afterOutsideClick.paletteOpen && afterOutsideClick.toggleState === 'closed', { toggle: afterOutsideClick.toggleState });

  // React toggle closes the palette.
  await tabJonah.getByTestId('react-button').click();
  await waitFor(async () => (await reactionSnapshot(tabJonah)).paletteOpen, BUDGET.uiMs, 'palette reopens for toggle test');
  await tabJonah.getByTestId('react-button').click();
  await waitFor(async () => !(await reactionSnapshot(tabJonah)).paletteOpen, BUDGET.uiMs, 'React toggle closes palette');
  const afterToggle = await reactionSnapshot(tabJonah);
  check('reaction.palette-toggle-closes', !afterToggle.paletteOpen && afterToggle.toggleState === 'closed', { toggle: afterToggle.toggleState });

  // One tap fires a burst and closes the palette.
  await tabJonah.getByTestId('react-button').click();
  await waitFor(async () => (await reactionSnapshot(tabJonah)).paletteOpen, BUDGET.uiMs, 'palette reopens to fire');
  await startReactionTimerProbe(tabJonah);
  await tabJonah.locator('[data-testid="reaction-button"][data-emoji="🎉"]').click();
  const fireAt = Date.now();
  const afterFire = await reactionSnapshot(tabJonah);
  check(
    'reaction.tap-fires-and-closes-palette',
    !afterFire.paletteOpen && afterFire.toggleState === 'closed' && afterFire.bursts.length >= 1,
    { paletteOpen: afterFire.paletteOpen, toggle: afterFire.toggleState, bursts: afterFire.bursts.length },
  );

  await waitFor(async () => {
    const own = await reactionSnapshot(tabJonah);
    const remote = await reactionSnapshot(tabMaya);
    return own.bursts.some((burst) => burst.emoji === '🎉') && remote.bursts.some((burst) => burst.emoji === '🎉') ? true : null;
  }, BUDGET.socialMs, 'Jonah 🎉 burst on both tabs', 30);
  const burstJonah = await reactionSnapshot(tabJonah);
  const burstMaya = await reactionSnapshot(tabMaya);
  const jonahOwnBurst = burstJonah.bursts.find((burst) => burst.emoji === '🎉');
  const mayaRemoteBurst = burstMaya.bursts.find((burst) => burst.emoji === '🎉');
  const jonahAnchor = anchorCheck(jonahOwnBurst, true);
  check(
    'reaction.jonah.local-preview-burst-anchored',
    Boolean(jonahOwnBurst && jonahOwnBurst.own && jonahOwnBurst.identity === identities.jonah && jonahOwnBurst.caption === 'Jonah reacted 🎉' && jonahOwnBurst.animationName === 'reaction-float') &&
      jonahAnchor.ok,
    { burst: jonahOwnBurst, anchor: jonahAnchor },
  );
  const mayaAnchor = anchorCheck(mayaRemoteBurst, false);
  check(
    'reaction.maya.sees-remote-burst-on-jonah-tile',
    Boolean(mayaRemoteBurst && !mayaRemoteBurst.own && mayaRemoteBurst.identity === identities.jonah && mayaRemoteBurst.caption === 'Jonah reacted 🎉' && mayaRemoteBurst.animationName === 'reaction-float') &&
      mayaRemoteBurst?.id === jonahOwnBurst?.id &&
      mayaAnchor.ok,
    { burst: mayaRemoteBurst, anchor: mayaAnchor, sameReactionId: mayaRemoteBurst?.id === jonahOwnBurst?.id },
  );

  // Screenshots mirroring Sheet frames A/B while the burst is alive. Reopen
  // Jonah's palette first, then capture both tabs in parallel so Maya's chat
  // view and Jonah's palette view land within the burst's full-opacity
  // keyframes (10%-62%). Sequential screenshots pushed the second past 2s.
  await tabJonah.getByTestId('react-button').click();
  await waitFor(async () => {
    const snap = await reactionSnapshot(tabJonah);
    return snap.paletteOpen && snap.bursts.some((burst) => burst.emoji === '🎉') ? snap : null;
  }, 1500, 'Jonah reopens palette while burst still alive', 20);
  const remainingToVisible = fireAt + 360 - Date.now();
  if (remainingToVisible > 0) await sleep(remainingToVisible);
  await Promise.all([
    shot(tabMaya, '10-maya-frame-a-chat-reaction-hand.png'),
    shot(tabJonah, '11-jonah-frame-b-palette-burst.png'),
  ]);
  await tabJonah.keyboard.press('Escape');
  await waitFor(async () => !(await reactionSnapshot(tabJonah)).paletteOpen, BUDGET.uiMs, 'palette closes before timer check');

  const logMayaReact = await logSnapshot(tabMaya);
  const logJonahReact = await logSnapshot(tabJonah);
  const reactionEntriesMaya = socialLogKinds(logMayaReact, 'reaction.sent');
  const reactionEntriesJonah = socialLogKinds(logJonahReact, 'reaction.sent');
  check(
    'reaction-mirrored-in-signaling-log',
    reactionEntriesMaya.some((entry) => entry.actor === identities.jonah && entry.text.includes('Jonah') && entry.text.includes('🎉 emoji burst')) &&
      reactionEntriesJonah.some((entry) => entry.actor === identities.jonah && entry.text.includes('Jonah') && entry.text.includes('🎉 emoji burst')),
    { maya: reactionEntriesMaya, jonah: reactionEntriesJonah },
  );

  // Burst stays ~2s, then the 2400ms timer removes it on both tabs. The
  // in-page probe recorded the 1.7s sample and exact removal time even if
  // screenshots above were still in flight.
  const timerProbe = await waitFor(async () => {
    const probe = await readReactionTimerProbe(tabJonah);
    return probe.removedAtMs !== null ? probe : null;
  }, 6000, '🎉 burst removed by 2400ms timer', 40);
  await waitFor(async () => {
    const own = await reactionSnapshot(tabJonah);
    const remote = await reactionSnapshot(tabMaya);
    return own.bursts.length === 0 && remote.bursts.length === 0 ? true : null;
  }, 6000, '🎉 bursts removed on both tabs', 40);
  const burstGoneElapsed = timerProbe.removedAtMs ?? -1;
  evidence.reactionTimer = { aliveAt1700: timerProbe.aliveAt1700, removedAtMs: burstGoneElapsed };
  check(
    'reaction.burst-lifecycle-2400ms-timer',
    timerProbe.aliveAt1700 && burstGoneElapsed >= 2200 && burstGoneElapsed <= 4200,
    { aliveAt1700: timerProbe.aliveAt1700, removedAtMs: burstGoneElapsed },
  );

  // Close Maya's chat so the 3-up grid screenshots show the full stage.
  await tabMaya.getByTestId('chat-close-button').click();
  await waitFor(async () => !(await chatSnapshot(tabMaya)).present, BUDGET.uiMs, 'Maya closes chat before Sam joins');

  // ---- Late join: Sam receives the raised-hand snapshot --------------------
  await waitFor(async () => countJsonlTypes('hand.raised') >= 2, 6000, 'hand.raised persisted to JSONL');
  await sleep(300);
  const handRaisedJsonlBaseline = countJsonlTypes('hand.raised');

  samContext = await makeContext('sam', false);
  const tabSam = await samContext.newPage();
  samPage = tabSam;
  wirePage(tabSam, 'Sam');
  await joinFromLobby(tabSam, 'Sam', true);
  for (const [label, page] of [
    ['Maya', tabMaya],
    ['Jonah', tabJonah],
    ['Sam', tabSam],
  ] as const) {
    await waitFor(
      async () => (await page.getByTestId('participant-count').innerText()).replace(/\s+/g, ' ').trim() === '3 in room',
      BUDGET.uiMs,
      `${label} sees 3 in room`,
    );
    await waitFor(
      async () => (await rosterSnapshot(page)).countLabel === '3 people',
      BUDGET.uiMs,
      `${label} roster shows 3 people`,
    );
  }
  identities.sam = (await tabSam.getByTestId('local-tile').getAttribute('data-identity')) ?? '';
  check(
    'late-join.sam-connected-roster-3',
    identityPattern.test(identities.sam) &&
      ![identities.maya, identities.jonah].includes(identities.sam) &&
      (await tabSam.locator('[data-testid="remote-tile"]').count()) === 2,
    { maya: identities.maya, jonah: identities.jonah, sam: identities.sam },
  );

  const lateJoinStart = Date.now();
  await waitFor(async () => {
    const hand = await handSnapshot(tabSam);
    const roster = await rosterSnapshot(tabSam);
    const jonahRemote = hand.remotes.find((tile) => tile.identity === identities.jonah);
    const jonahRoster = roster.entries.find((entry) => entry.identity === identities.jonah);
    return Boolean(
      jonahRemote?.handRaised &&
        jonahRemote.badge === 'Hand raised' &&
        jonahRoster?.handRaised &&
        jonahRoster.hasHandBadge &&
        !hand.local.handRaised &&
        hand.buttonState === 'idle',
    );
  }, BUDGET.handReplayMs, 'Sam sees Jonah raised hand via hand.state', 80);
  const lateJoinMs = Date.now() - lateJoinStart;
  const handSam = await handSnapshot(tabSam);
  const rosterSam = await rosterSnapshot(tabSam);
  const logSamLate = await logSnapshot(tabSam);
  const samJonahRoster = rosterSam.entries.find((entry) => entry.identity === identities.jonah);
  const samMayaRoster = rosterSam.entries.find((entry) => entry.identity === identities.maya);
  const samOwnRoster = rosterSam.entries.find((entry) => entry.identity === identities.sam);
  const samJonahTile = handSam.remotes.find((tile) => tile.identity === identities.jonah);
  check(
    'late-join.sam-sees-jonah-raised-hand-without-log',
    Boolean(samJonahTile && samJonahTile.handRaised && samJonahTile.badge === 'Hand raised') &&
      Boolean(samJonahRoster && samJonahRoster.handRaised && samJonahRoster.hasHandBadge) &&
      Boolean(samMayaRoster && !samMayaRoster.handRaised && !samMayaRoster.hasHandBadge) &&
      Boolean(samOwnRoster && samOwnRoster.local && !samOwnRoster.handRaised) &&
      handSam.buttonState === 'idle' &&
      socialLogEntries(logSamLate).filter((entry) => entry.type.startsWith('hand.')).length === 0,
    {
      replayMs: lateJoinMs,
      tile: samJonahTile,
      jonahRoster: samJonahRoster,
      samSocialLogs: socialLogEntries(logSamLate),
    },
  );
  await sleep(500);
  const handRaisedJsonlAfterSam = countJsonlTypes('hand.raised');
  const handStateJsonlAfterSam = countJsonlTypes('hand.state');
  check(
    'late-join.snapshot-replayed-without-extra-hand-logs',
    handRaisedJsonlAfterSam === handRaisedJsonlBaseline && handRaisedJsonlBaseline >= 2 && handStateJsonlAfterSam === 0,
    { baseline: handRaisedJsonlBaseline, afterSam: handRaisedJsonlAfterSam, handStateEvents: handStateJsonlAfterSam, replayMs: lateJoinMs },
  );

  // Maya and Jonah now see a 3-up grid; Jonah's badges persist.
  await waitFor(async () => (await handSnapshot(tabMaya)).remoteTileCount === 2 && (await handSnapshot(tabJonah)).remoteTileCount === 2, BUDGET.uiMs, 'Maya + Jonah switch to 3-up grid');
  const handMaya3 = await handSnapshot(tabMaya);
  const handJonah3 = await handSnapshot(tabJonah);
  const rosterMaya3 = await rosterSnapshot(tabMaya);
  const rosterJonah3 = await rosterSnapshot(tabJonah);
  check(
    'late-join.grid-keeps-jonah-hand-badges',
    Boolean(handMaya3.remotes.find((tile) => tile.identity === identities.jonah && tile.handRaised && tile.badge === 'Hand raised')) &&
      Boolean(handJonah3.local.handRaised && handJonah3.local.badge === 'Hand raised') &&
      Boolean(rosterMaya3.entries.find((entry) => entry.identity === identities.jonah && entry.handRaised && entry.hasHandBadge)) &&
      Boolean(rosterJonah3.entries.find((entry) => entry.identity === identities.jonah && entry.handRaised && entry.hasHandBadge)) &&
      rosterMaya3.entries.length === 3 &&
      rosterJonah3.entries.length === 3,
    { maya: handMaya3, jonahLocal: handJonah3.local, rosterMaya: rosterMaya3.entries },
  );
  await shot(tabSam, '12-sam-late-join-sees-hand.png');
  await shot(tabMaya, '13-maya-three-up-hand.png');
  // ---- Maya reacts 👍 with reduced motion (static fade), seen by Jonah + Sam
  await tabMaya.emulateMedia({ reducedMotion: 'reduce' });
  await tabMaya.getByTestId('react-button').click();
  await waitFor(async () => (await reactionSnapshot(tabMaya)).paletteOpen, BUDGET.uiMs, 'Maya palette opens');
  await startReactionTimerProbe(tabMaya);
  await tabMaya.locator('[data-testid="reaction-button"][data-emoji="👍"]').click();
  const fireAt2 = Date.now();
  await waitFor(async () => {
    const own = await reactionSnapshot(tabMaya);
    const jonah = await reactionSnapshot(tabJonah);
    const sam = await reactionSnapshot(tabSam);
    const hasThumb = (bursts: BurstProbe[]) => bursts.some((burst) => burst.emoji === '👍');
    return hasThumb(own.bursts) && hasThumb(jonah.bursts) && hasThumb(sam.bursts) ? true : null;
  }, BUDGET.socialMs, 'Maya 👍 burst on all three tabs', 30);
  const thumbMaya = await reactionSnapshot(tabMaya);
  const thumbJonah = await reactionSnapshot(tabJonah);
  const thumbSam = await reactionSnapshot(tabSam);
  const findThumb = (bursts: BurstProbe[]) => bursts.find((burst) => burst.emoji === '👍');
  const ownThumb = findThumb(thumbMaya.bursts);
  const jonahThumb = findThumb(thumbJonah.bursts);
  const samThumb = findThumb(thumbSam.bursts);
  const ownThumbAnchor = anchorCheck(ownThumb, true);
  const jonahThumbAnchor = anchorCheck(jonahThumb, false);
  const samThumbAnchor = anchorCheck(samThumb, false);
  check(
    'reaction.maya.reduced-motion-static-fade',
    Boolean(ownThumb && ownThumb.own && ownThumb.identity === identities.maya && ownThumb.caption === 'Maya reacted 👍' && ownThumb.animationName === 'reaction-fade' && ownThumb.emojiAnimationName === 'none') &&
      ownThumbAnchor.ok &&
      Boolean(jonahThumb && !jonahThumb.own && jonahThumb.identity === identities.maya && jonahThumb.caption === 'Maya reacted 👍' && jonahThumb.animationName === 'reaction-float') &&
      jonahThumbAnchor.ok &&
      Boolean(samThumb && !samThumb.own && samThumb.identity === identities.maya && samThumb.caption === 'Maya reacted 👍' && samThumb.animationName === 'reaction-float') &&
      samThumbAnchor.ok,
    {
      maya: { burst: ownThumb, anchor: ownThumbAnchor },
      jonah: { burst: jonahThumb, anchor: jonahThumbAnchor },
      sam: { burst: samThumb, anchor: samThumbAnchor },
    },
  );
  const logMayaThumbMaya = await logSnapshot(tabMaya);
  const logMayaThumbJonah = await logSnapshot(tabJonah);
  const logMayaThumbSam = await logSnapshot(tabSam);
  const thumbLogOk = (log: LogSnapshot) =>
    socialLogKinds(log, 'reaction.sent').some(
      (entry) => entry.actor === identities.maya && entry.text.includes('Maya') && entry.text.includes('👍 emoji burst'),
    );
  check(
    'reaction.maya.thumbs-up-synced-all-participants',
    thumbLogOk(logMayaThumbMaya) && thumbLogOk(logMayaThumbJonah) && thumbLogOk(logMayaThumbSam) && ownThumb?.id === jonahThumb?.id && jonahThumb?.id === samThumb?.id,
    {
      maya: socialLogKinds(logMayaThumbMaya, 'reaction.sent'),
      jonah: socialLogKinds(logMayaThumbJonah, 'reaction.sent'),
      sam: socialLogKinds(logMayaThumbSam, 'reaction.sent'),
    },
  );
  await sleep(320);
  await shot(tabMaya, '14-maya-reaction-reduced-motion.png');
  await shot(tabJonah, '15-jonah-sees-maya-reaction.png');
  const thumbProbe = await waitFor(async () => {
    const probe = await readReactionTimerProbe(tabMaya);
    return probe.removedAtMs !== null ? probe : null;
  }, 6000, 'Maya 👍 burst removed by 2400ms timer', 40);
  await waitFor(async () => {
    const a = await reactionSnapshot(tabMaya);
    const b = await reactionSnapshot(tabJonah);
    const c = await reactionSnapshot(tabSam);
    return a.bursts.length === 0 && b.bursts.length === 0 && c.bursts.length === 0 ? true : null;
  }, 6000, 'Maya 👍 burst removed on all tabs', 40);
  const thumbElapsed = thumbProbe.removedAtMs ?? -1;
  await tabMaya.emulateMedia({ reducedMotion: 'no-preference' });
  evidence.reactionTimerReducedMotion = { aliveAt1700: thumbProbe.aliveAt1700, removedAtMs: thumbElapsed };
  check(
    'reaction.reduced-motion-timer-still-removes',
    thumbProbe.aliveAt1700 && thumbElapsed >= 2200 && thumbElapsed <= 4200,
    { aliveAt1700: thumbProbe.aliveAt1700, removedAtMs: thumbElapsed },
  );

  // ---- Jonah lowers hand ---------------------------------------------------
  await tabJonah.getByTestId('hand-button').click();
  await waitFor(async () => {
    const snap = await handSnapshot(tabJonah);
    return snap.buttonState === 'idle' && !snap.local.handRaised && snap.local.badge === '' ? snap : null;
  }, BUDGET.socialMs, 'Jonah lowers hand');
  const handLoweredJonah = await handSnapshot(tabJonah);
  await waitFor(async () => {
    const maya = await handSnapshot(tabMaya);
    const sam = await handSnapshot(tabSam);
    const mayaTile = maya.remotes.find((tile) => tile.identity === identities.jonah);
    const samTile = sam.remotes.find((tile) => tile.identity === identities.jonah);
    return Boolean(mayaTile && !mayaTile.handRaised && mayaTile.badge === '' && samTile && !samTile.handRaised && samTile.badge === '');
  }, BUDGET.socialMs, 'Maya + Sam see Jonah hand lowered');
  const handLoweredMaya = await handSnapshot(tabMaya);
  const handLoweredSam = await handSnapshot(tabSam);
  const rosterLoweredMaya = await rosterSnapshot(tabMaya);
  const rosterLoweredJonah = await rosterSnapshot(tabJonah);
  const rosterLoweredSam = await rosterSnapshot(tabSam);
  check(
    'hand.lower-clears-badges-everywhere',
    handLoweredJonah.buttonText === 'Raise hand' &&
      handLoweredJonah.buttonPressed === 'false' &&
      !handLoweredJonah.local.handRaised &&
      handLoweredJonah.local.badge === '' &&
      handLoweredMaya.remotes.every((tile) => !tile.handRaised && tile.badge === '') &&
      handLoweredSam.remotes.every((tile) => !tile.handRaised && tile.badge === '') &&
      [rosterLoweredMaya, rosterLoweredJonah, rosterLoweredSam].every((roster) => roster.entries.every((entry) => !entry.handRaised && !entry.hasHandBadge)),
    {
      jonah: handLoweredJonah,
      mayaRemotes: handLoweredMaya.remotes,
      samRemotes: handLoweredSam.remotes,
      rosters: [rosterLoweredMaya.entries, rosterLoweredJonah.entries, rosterLoweredSam.entries],
    },
  );
  const logLowerMaya = await logSnapshot(tabMaya);
  const logLowerJonah = await logSnapshot(tabJonah);
  const logLowerSam = await logSnapshot(tabSam);
  const lowerLogOk = (log: LogSnapshot) =>
    socialLogKinds(log, 'hand.lowered').some((entry) => entry.actor === identities.jonah && entry.text.includes('Jonah') && entry.text.includes('lowered hand'));
  check(
    'hand.lower-mirrored-in-all-signaling-logs',
    lowerLogOk(logLowerMaya) && lowerLogOk(logLowerJonah) && lowerLogOk(logLowerSam),
    {
      maya: socialLogKinds(logLowerMaya, 'hand.lowered'),
      jonah: socialLogKinds(logLowerJonah, 'hand.lowered'),
      sam: socialLogKinds(logLowerSam, 'hand.lowered'),
    },
  );
  await shot(tabMaya, '16-maya-hand-lowered.png');
  await shot(tabSam, '17-sam-hand-lowered.png');

  // ---- Ephemeral: Maya leaves and rejoins ---------------------------------
  const oldMaya = identities.maya;
  await tabMaya.getByTestId('leave-button').click();
  await tabMaya.getByTestId('lobby-room').waitFor({ state: 'visible', timeout: BUDGET.uiMs });
  for (const [label, page] of [
    ['Jonah', tabJonah],
    ['Sam', tabSam],
  ] as const) {
    await waitFor(
      async () =>
        (await page.getByTestId('participant-count').innerText()).replace(/\s+/g, ' ').trim() === '2 in room' &&
        !(await rosterSnapshot(page)).entries.some((entry) => entry.identity === oldMaya),
      BUDGET.uiMs,
      `${label} sees Maya leave`,
    );
  }
  check(
    'ephemeral.leave-returns-to-lobby-and-removes-maya',
    (await tabMaya.getByTestId('lobby-room').isVisible()) &&
      (await tabMaya.getByTestId('lobby-room').inputValue()) === ROOM &&
      (await tabMaya.getByTestId('lobby-name').inputValue()) === 'Maya' &&
      (await tabJonah.locator('[data-testid="remote-tile"]').count()) === 1 &&
      (await tabSam.locator('[data-testid="remote-tile"]').count()) === 1,
    {
      lobbyRoom: await tabMaya.getByTestId('lobby-room').inputValue(),
      lobbyName: await tabMaya.getByTestId('lobby-name').inputValue(),
      jonahRemotes: await tabJonah.locator('[data-testid="remote-tile"]').count(),
      samRemotes: await tabSam.locator('[data-testid="remote-tile"]').count(),
    },
  );

  await tabMaya.getByTestId('lobby-join').click();
  await waitConnected(tabMaya, 'Maya (rejoined)');
  for (const page of [tabMaya, tabJonah, tabSam]) {
    await waitFor(
      async () => (await page.getByTestId('participant-count').innerText()).replace(/\s+/g, ' ').trim() === '3 in room',
      BUDGET.uiMs,
      'room back to 3 after Maya rejoins',
    );
  }
  identities.mayaRejoined = (await tabMaya.getByTestId('local-tile').getAttribute('data-identity')) ?? '';
  check(
    'ephemeral.rejoin-mints-fresh-identity',
    identityPattern.test(identities.mayaRejoined) &&
      ![oldMaya, identities.jonah, identities.sam].includes(identities.mayaRejoined),
    { oldMaya, newMaya: identities.mayaRejoined },
  );
  const freshChatClosed = await chatSnapshot(tabMaya);
  await tabMaya.getByTestId('chat-toggle-button').click();
  await waitFor(async () => (await chatSnapshot(tabMaya)).open, BUDGET.uiMs, 'rejoined Maya opens chat');
  const freshChat = await chatSnapshot(tabMaya);
  const freshRoster = await rosterSnapshot(tabMaya);
  const freshHand = await handSnapshot(tabMaya);
  const freshLog = await logSnapshot(tabMaya);
  check(
    'ephemeral.rejoined-chat-is-empty',
    !freshChatClosed.present &&
      freshChatClosed.badge === null &&
      freshChatClosed.toggleState === 'closed' &&
      freshChat.open &&
      freshChat.messages.length === 0 &&
      freshChat.dayChip === '' &&
      Boolean(freshChat.emptyText && freshChat.emptyText.includes('No messages yet') && freshChat.emptyText.includes('Say hello to everyone in the room.')) &&
      freshRoster.countLabel === '3 people' &&
      freshRoster.entries.every((entry) => !entry.handRaised && !entry.hasHandBadge) &&
      freshHand.buttonState === 'idle' &&
      !freshHand.local.handRaised &&
      socialLogEntries(freshLog).length === 0,
    {
      closed: { present: freshChatClosed.present, badge: freshChatClosed.badge, toggle: freshChatClosed.toggleState },
      reopened: { open: freshChat.open, messages: freshChat.messages.length, empty: freshChat.emptyText, dayChip: freshChat.dayChip },
      roster: freshRoster.entries,
      hand: freshHand,
      socialLogEntries: socialLogEntries(freshLog),
    },
  );
  await shot(tabMaya, '18-maya-rejoined-empty-chat.png');
}

// ---------------------------------------------------------------------------
// Signaling log assertions (JSONL + LiveKit server log)
// ---------------------------------------------------------------------------

function evaluateSignaling(): void {
  const rawEvents = existsSync(APP_EVENTS) ? readFileSync(APP_EVENTS, 'utf8') : '';
  let events: Array<{
    ts?: unknown;
    actor?: unknown;
    room?: unknown;
    type?: unknown;
    detail?: Record<string, unknown>;
  }> = [];
  let parseError = '';
  try {
    events = readJsonl(APP_EVENTS) as typeof events;
  } catch (error) {
    parseError = errorText(error);
  }
  const typeOf = (event: { type?: unknown }) => String(event.type ?? '');
  const actorOf = (event: { actor?: unknown }) => String(event.actor ?? '');
  const detailOf = (event: { detail?: Record<string, unknown> }) => event.detail ?? {};
  const oldMaya = identities.maya;
  const newMaya = identities.mayaRejoined;
  const jonah = identities.jonah;
  const sam = identities.sam;

  check('events.jsonl.parseable', parseError === '' && events.length > 0, { lineCount: events.length, parseError: parseError || null });
  check(
    'events.jsonl.shape',
    events.every(
      (event) =>
        typeof event.ts === 'string' &&
        typeof event.actor === 'string' &&
        typeof event.room === 'string' &&
        typeof event.type === 'string' &&
        typeof event.detail === 'object' &&
        event.detail !== null,
    ),
    { sampleKeys: events[0] ? Object.keys(events[0]) : [] },
  );
  check(
    'events.jsonl.all-in-room',
    events.every((event) => event.room === ROOM),
    { rooms: Array.from(new Set(events.map((event) => String(event.room ?? '')))) },
  );

  const rejections = events.filter((event) => typeOf(event) === 'token.rejected' || typeOf(event) === 'event.rejected');
  check('events.no-rejections', rejections.length === 0, { rejections: rejections.slice(0, 5) });

  // Token requests and grants: same shape as before, one extra for Maya's rejoin.
  const requested = events.filter((event) => typeOf(event) === 'token.requested');
  const issued = events.filter((event) => typeOf(event) === 'token.issued');
  const requestedNames = requested.map((event) => String(detailOf(event).name ?? ''));
  check(
    'events.token.requests-cover-maya-jonah-sam-and-maya-rejoin',
    requested.length === 4 && requestedNames.join(',') === 'Maya,Jonah,Sam,Maya' && issued.length === 4,
    { requested: requestedNames, issued: issued.length },
  );
  const expectedGrants = { roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, maxParticipants: 0 };
  const issuedIdentities = issued.map((event) => actorOf(event));
  const issuedDetail = issued.map((event) => detailOf(event));
  const tokenIssuedOk =
    issued.length === 4 &&
    new Set(issuedIdentities).size === 4 &&
    [oldMaya, jonah, sam, newMaya].every((identity) => issuedIdentities.includes(identity)) &&
    issued.every((event) => {
      const detail = detailOf(event);
      return actorOf(event) === detail.identity && detail.ttlSeconds === 7200;
    }) &&
    issuedDetail.every((detail) => JSON.stringify(detail.grants) === JSON.stringify(expectedGrants)) &&
    issuedDetail.every((detail) => !('roomConfig' in detail)) &&
    !/roomConfig/.test(rawEvents);
  check(
    'events.token.grants-ttl-unchanged-no-roomconfig',
    tokenIssuedOk,
    {
      actors: issuedIdentities,
      names: issuedDetail.map((detail) => detail.name),
      ttls: issuedDetail.map((detail) => detail.ttlSeconds),
      grants: issuedDetail[0]?.grants ?? null,
      distinctIdentities: new Set(issuedIdentities).size,
    },
  );

  // Social traffic allowlist + mirroring.
  const types = events.map(typeOf);
  const socialTypes = types.filter((type) => type.startsWith('chat.') || type.startsWith('reaction.') || type.startsWith('hand.'));
  const knownSocial = new Set(['chat.message', 'reaction.sent', 'hand.raised', 'hand.lowered']);
  check(
    'events.social.allowlisted-family-only',
    ['chat.message', 'reaction.sent', 'hand.raised', 'hand.lowered'].every((type) => socialTypes.includes(type)) &&
      socialTypes.every((type) => knownSocial.has(type)) &&
      !types.includes('hand.state'),
    { socialCounts: countTypes(socialTypes) },
  );

  const chatEvents = events.filter((event) => typeOf(event) === 'chat.message');
  const chatExpected: Array<[string, string, string]> = [
    [CHAT.m1, oldMaya, 'Maya'],
    [CHAT.m2, jonah, 'Jonah'],
    [CHAT.m3, jonah, 'Jonah'],
    [CHAT.m4, jonah, 'Jonah'],
  ];
  const chatAttributionOk =
    chatEvents.length === 8 &&
    chatExpected.every(([text, actor, name]) => {
      const matching = chatEvents.filter((event) => detailOf(event).text === text);
      return (
        matching.length === 2 &&
        matching.every(
          (event) =>
            actorOf(event) === actor &&
            detailOf(event).name === name &&
            typeof detailOf(event).id === 'string' &&
            String(detailOf(event).id).length > 0,
        )
      );
    });
  check('events.chat.attributed-to-sender', chatAttributionOk, {
    count: chatEvents.length,
    rows: chatEvents.map((event) => ({ actor: actorOf(event), name: detailOf(event).name, text: detailOf(event).text })),
  });

  const reactionEvents = events.filter((event) => typeOf(event) === 'reaction.sent');
  const partyEvents = reactionEvents.filter((event) => detailOf(event).emoji === '🎉');
  const thumbEvents = reactionEvents.filter((event) => detailOf(event).emoji === '👍');
  check(
    'events.reaction.attributed-to-sender',
    reactionEvents.length === 5 &&
      partyEvents.length === 2 &&
      partyEvents.every((event) => actorOf(event) === jonah && detailOf(event).name === 'Jonah') &&
      thumbEvents.length === 3 &&
      thumbEvents.every((event) => actorOf(event) === oldMaya && detailOf(event).name === 'Maya'),
    {
      count: reactionEvents.length,
      emojis: reactionEvents.map((event) => ({ emoji: detailOf(event).emoji, actor: actorOf(event), name: detailOf(event).name })),
    },
  );

  const handRaised = events.filter((event) => typeOf(event) === 'hand.raised');
  const handLowered = events.filter((event) => typeOf(event) === 'hand.lowered');
  check(
    'events.hand.attributed-and-snapshot-not-logged',
    handRaised.length === 2 &&
      handRaised.every((event) => actorOf(event) === jonah && detailOf(event).name === 'Jonah' && detailOf(event).raised === true) &&
      handLowered.length === 3 &&
      handLowered.every((event) => actorOf(event) === jonah && detailOf(event).name === 'Jonah' && detailOf(event).raised === false) &&
      !types.includes('hand.state'),
    {
      raised: handRaised.map((event) => ({ actor: actorOf(event), name: detailOf(event).name, raised: detailOf(event).raised })),
      lowered: handLowered.map((event) => ({ actor: actorOf(event), name: detailOf(event).name, raised: detailOf(event).raised })),
      handStateCount: types.filter((type) => type === 'hand.state').length,
    },
  );

  check(
    'events.jsonl.no-jwt-or-secret',
    !/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(rawEvents) &&
      !/devkey/.test(rawEvents) &&
      !/"apiSecret"|LIVEKIT_API_SECRET/.test(rawEvents),
    { rawLength: rawEvents.length },
  );

  // LiveKit server log.
  const livekitLog = existsSync(LIVEKIT_LOG) ? readFileSync(LIVEKIT_LOG, 'utf8') : '';
  const livekitLines = livekitLog.split(/\r?\n/).filter((line) => line.trim().length > 0);
  check(
    'events.livekit-log.room-and-all-participants',
    livekitLines.length > 20 &&
      livekitLog.includes(ROOM) &&
      [oldMaya, newMaya, jonah, sam].every((identity) => identity.length > 0 && livekitLog.includes(identity)),
    {
      lines: livekitLines.length,
      hasRoom: livekitLog.includes(ROOM),
      identities: { oldMaya: livekitLog.includes(oldMaya), newMaya: livekitLog.includes(newMaya), jonah: livekitLog.includes(jonah), sam: livekitLog.includes(sam) },
    },
  );
  const appServerLog = existsSync(APP_SERVER_LOG) ? readFileSync(APP_SERVER_LOG, 'utf8') : '';
  check(
    'events.server-logs-no-secrets',
    !/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(appServerLog + livekitLog) &&
      !/devkey/.test(appServerLog) &&
      !/"apiSecret"/.test(appServerLog),
    { appServerLogLength: appServerLog.length, livekitLogLength: livekitLog.length },
  );

  // Zero token changes: the token issuance source is untouched.
  const tokenDiff = spawnSync('git', ['diff', '--exit-code', '--', 'src/server/livekit-token.ts'], { cwd: ROOT, encoding: 'utf8' });
  check(
    'token.livekit-token-source-unchanged',
    tokenDiff.status === 0,
    { status: tokenDiff.status, diff: truncate((tokenDiff.stdout ?? '').trim(), 400) || null },
  );

  evidence.signaling = {
    typeCounts: countTypes(types),
    socialCounts: countTypes(socialTypes),
    tokenRequests: requestedNames,
    tokenIssued: issuedDetail.map((detail) => ({ name: detail.name, identity: detail.identity, ttlSeconds: detail.ttlSeconds, grants: detail.grants })),
  };
}

function countTypes(types: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const type of types) counts[type] = (counts[type] ?? 0) + 1;
  return counts;
}

// ---------------------------------------------------------------------------
// Video assembly
// ---------------------------------------------------------------------------

function combineVideos(): void {
  if (!existsSync(MAYA_VIDEO) || !existsSync(JONAH_VIDEO)) {
    check('recording.webm-files', false, { maya: existsSync(MAYA_VIDEO), jonah: existsSync(JONAH_VIDEO) });
    return;
  }
  check('recording.webm-files', true, { mayaBytes: readFileSync(MAYA_VIDEO).length, jonahBytes: readFileSync(JONAH_VIDEO).length });
  const scaleW = VIDEO_END.width / 2;
  const scaleH = VIDEO_END.height;
  const filter =
    `[0:v]scale=${scaleW}:${scaleH}:flags=lanczos,setsar=1[a];` +
    `[1:v]scale=${scaleW}:${scaleH}:flags=lanczos,setsar=1[b];` +
    `[a][b]hstack=inputs=2[v]`;
  const ffmpeg = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      MAYA_VIDEO,
      '-i',
      JONAH_VIDEO,
      '-filter_complex',
      filter,
      '-map',
      '[v]',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-r',
      '25',
      '-movflags',
      '+faststart',
      '-an',
      SOCIAL_MP4,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  if (ffmpeg.status !== 0) {
    check('recording.ffmpeg-combine', false, { status: ffmpeg.status }, (ffmpeg.stderr ?? '').slice(-800));
    return;
  }
  const probe = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height,pix_fmt,r_frame_rate:format=duration,size',
      '-of',
      'json',
      SOCIAL_MP4,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  let probeJson: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> } = {};
  try {
    probeJson = JSON.parse(probe.stdout ?? '{}');
  } catch {
    probeJson = {};
  }
  const stream = probeJson.streams?.[0] ?? {};
  const format = probeJson.format ?? {};
  const duration = Number(format.duration ?? 0);
  const size = Number(format.size ?? 0);
  check(
    'recording.room-social-mp4.ffprobe',
    probe.status === 0 &&
      stream.codec_name === 'h264' &&
      stream.width === VIDEO_END.width &&
      stream.height === VIDEO_END.height &&
      stream.pix_fmt === 'yuv420p' &&
      duration > 8 &&
      size > 100_000,
    {
      codec_name: stream.codec_name,
      width: stream.width,
      height: stream.height,
      pix_fmt: stream.pix_fmt,
      r_frame_rate: stream.r_frame_rate,
      durationSeconds: Number(duration.toFixed(2)),
      sizeBytes: size,
    },
  );

  // Poster frame from the middle of the run.
  const posterTime = Math.max(1, duration * 0.55);
  const poster = spawnSync(
    'ffmpeg',
    ['-y', '-hide_banner', '-loglevel', 'error', '-ss', posterTime.toFixed(2), '-i', SOCIAL_MP4, '-frames:v', '1', '-update', '1', POSTER_PNG],
    { cwd: ROOT, encoding: 'utf8' },
  );
  check('recording.poster', poster.status === 0 && existsSync(POSTER_PNG), { poster: POSTER_PNG, atSeconds: Number(posterTime.toFixed(2)), status: poster.status });
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

let browserVersion = '';
let livekitVersion = '';
let ffmpegVersion = '';

function writeSummary(): void {
  const git = gitInfo();
  const failed = assertions.filter((assertion) => !assertion.pass);
  const summary = {
    timestamp: new Date().toISOString(),
    commit: git,
    room: ROOM,
    participants: [
      { role: 'maya', name: 'Maya', identity: identities.maya || null, rejoinedIdentity: identities.mayaRejoined || null },
      { role: 'jonah', name: 'Jonah', identity: identities.jonah || null },
      { role: 'sam', name: 'Sam (late joiner)', identity: identities.sam || null },
    ],
    environment: {
      node: process.version,
      platform: `${process.platform} ${release()} ${arch()}`,
      browser: browserVersion || 'Chromium (Playwright bundled)',
      livekitServer: livekitVersion,
      ffmpeg: ffmpegVersion,
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
      videoOutput: `${VIDEO_END.width}x${VIDEO_END.height}`,
      harness: 'scripts/record-room-social.ts (Playwright Chromium headless)',
    },
    mediaNote:
      'Chromium synthetic camera and microphone were used (--use-fake-device-for-media-stream, --use-fake-ui-for-media-stream). The video pattern and audio tone are generated by the browser, not real hardware. Sam joined without recording for the late-join hand.state check.',
    socialData:
      'Chat, reactions and hand signals travel over LiveKit reliable publishData on topic looma.room using the existing canPublishData grant. Sender identity/name come from the LiveKit participant, never from the payload.',
    passed: failed.length === 0 && flowError === null,
    assertionCount: assertions.length,
    failedCount: failed.length,
    flowError,
    assertions,
    evidence,
    files: {
      mp4: SOCIAL_MP4,
      mayaVideo: MAYA_VIDEO,
      jonahVideo: JONAH_VIDEO,
      poster: existsSync(POSTER_PNG) ? POSTER_PNG : null,
      screenshots,
      appEvents: APP_EVENTS,
      livekitLog: LIVEKIT_LOG,
      appServerLog: APP_SERVER_LOG,
      runSummary: RUN_SUMMARY,
    },
  };
  writeFileSync(RUN_SUMMARY, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log('[social] cleaning artifacts');
  rmSync(ARTIFACTS, { recursive: true, force: true });
  for (const dir of [RECORDING_DIR, SIGNALING_DIR, SCREENSHOTS_DIR]) mkdirSync(dir, { recursive: true });
  writeFileSync(LIVEKIT_LOG, '');
  writeFileSync(APP_SERVER_LOG, '');

  livekitVersion = existsSync(LIVEKIT_BIN) ? runVersion(LIVEKIT_BIN, ['--version']) : 'missing (.tools/livekit-server.exe)';
  ffmpegVersion = runVersion('ffmpeg', ['-version']);
  console.log(`[social] livekit: ${livekitVersion}; ffmpeg: ${ffmpegVersion}`);

  console.log('[social] building app (pnpm build)');
  const build = spawnSync('pnpm', ['build'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (build.status !== 0) {
    check('build.passed', false, { status: build.status }, 'pnpm build failed');
    writeSummary();
    process.exitCode = 1;
    return;
  }
  check('build.passed', true, { status: 0 });

  try {
    if (!existsSync(LIVEKIT_BIN)) {
      throw new Error(
        `LiveKit server binary not found at ${LIVEKIT_BIN}. Download livekit-server v1.14.1 into .tools/ or run LiveKit with Docker (see README).`,
      );
    }
    for (const [label, port] of [
      ['LiveKit', LIVEKIT_PORT],
      ['app server', APP_PORT],
    ] as const) {
      if (await canConnect('127.0.0.1', port, 300)) {
        throw new Error(`Port ${port} (${label}) is already in use. Stop the process using it and retry.`);
      }
    }

    console.log('[social] starting LiveKit server (--dev --bind 127.0.0.1)');
    livekitProc = spawnToLog(LIVEKIT_BIN, ['--dev', '--bind', '127.0.0.1'], LIVEKIT_LOG, {
      cwd: ROOT,
      env: { ...process.env },
      windowsHide: true,
    });
    await waitFor(
      async () => {
        if (livekitProc && livekitProc.exitCode !== null) {
          throw new Error(`LiveKit exited early with code ${livekitProc.exitCode}:\n${tailFile(LIVEKIT_LOG)}`);
        }
        return canConnect('127.0.0.1', LIVEKIT_PORT, 400);
      },
      20_000,
      'LiveKit port 7880',
      250,
    );
    check('livekit.started', true, { port: LIVEKIT_PORT, log: LIVEKIT_LOG });

    console.log('[social] starting Looma server on 127.0.0.1:3001');
    appProc = spawnToLog(
      process.execPath,
      [join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(APP_PORT), '-H', '127.0.0.1'],
      APP_SERVER_LOG,
      {
        cwd: ROOT,
        env: {
          ...process.env,
          PORT: String(APP_PORT),
          HOST: '127.0.0.1',
          LIVEKIT_URL,
          LIVEKIT_API_KEY: 'devkey',
          LIVEKIT_API_SECRET: 'secret',
          LOOMA_EVENT_LOG: APP_EVENTS,
        },
        windowsHide: true,
      },
    );
    await waitFor(
      async () => {
        if (appProc && appProc.exitCode !== null) {
          throw new Error(`App server exited early with code ${appProc.exitCode}:\n${tailFile(APP_SERVER_LOG)}`);
        }
        try {
          const response = await fetch(`${BASE_URL}/api/health`);
          return response.ok;
        } catch {
          return false;
        }
      },
      20_000,
      'Looma server health',
      250,
    );
    check('app-server.started', true, { url: BASE_URL });

    await runScenario();
    browserVersion = browser ? `Chromium ${browser.version()}` : '';
  } catch (error) {
    flowError = errorText(error);
    check('scenario.completed', false, null, flowError);
    console.error(`[social] scenario failed: ${flowError}`);
  } finally {
    if (browser) browserVersion = `Chromium ${browser.version()}`;
    await finalizeBrowser();
    await stopServers();
  }

  console.log('[social] checking signaling logs');
  try {
    evaluateSignaling();
  } catch (error) {
    check('signaling.assertions', false, null, errorText(error));
  }

  console.log('[social] assembling side-by-side MP4');
  try {
    combineVideos();
  } catch (error) {
    check('recording.assembly', false, null, errorText(error));
  }

  writeSummary();
  const failed = assertions.filter((assertion) => !assertion.pass);
  console.log(`[social] summary -> ${RUN_SUMMARY}`);
  console.log(`[social] ${assertions.length - failed.length}/${assertions.length} assertions passed`);
  if (failed.length > 0) {
    console.error('[social] FAILED assertions:');
    for (const assertion of failed) console.error(`  - ${assertion.name}${assertion.detail ? `: ${assertion.detail}` : ''}`);
  }
  process.exitCode = failed.length > 0 || flowError !== null ? 1 : 0;
}

main().catch((error) => {
  console.error(`[social] fatal: ${errorText(error)}`);
  process.exitCode = 1;
});





