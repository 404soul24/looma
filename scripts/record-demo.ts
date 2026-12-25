/**
 * Looma two-tab recording harness.
 *
 * Builds the app, starts the self-hosted LiveKit server and the Looma server,
 * drives two Chromium pages (Maya and Jonah) through the real lobby UI with
 * Chromium's synthetic camera and microphone, asserts live media, signaling
 * logs and UI state, records both pages, and combines them side by side.
 *
 * Run with: pnpm record:demo
 */
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { arch, release } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page, type Video } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACTS = join(ROOT, 'artifacts');
const RECORDING_DIR = join(ARTIFACTS, 'recording');
const SIGNALING_DIR = join(ARTIFACTS, 'signaling');
const SCREENSHOTS_DIR = join(ARTIFACTS, 'screenshots');

const LIVEKIT_LOG = join(SIGNALING_DIR, 'livekit-server.log');
const APP_EVENTS = join(SIGNALING_DIR, 'app-events.jsonl');
const APP_SERVER_LOG = join(SIGNALING_DIR, 'app-server.log');
const RUN_SUMMARY = join(ARTIFACTS, 'run-summary.json');
const TAB_A_VIDEO = join(RECORDING_DIR, 'tab-a.webm');
const TAB_B_VIDEO = join(RECORDING_DIR, 'tab-b.webm');
const DEMO_MP4 = join(RECORDING_DIR, 'demo.mp4');
const POSTER_PNG = join(RECORDING_DIR, 'poster.png');

const LIVEKIT_BIN = join(ROOT, '.tools', process.platform === 'win32' ? 'livekit-server.exe' : 'livekit-server');
const APP_PORT = 3001;
const LIVEKIT_PORT = 7880;
const LIVEKIT_URL = `ws://127.0.0.1:${LIVEKIT_PORT}`;
const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
const ROOM = 'looma-demo';
const VIEWPORT = { width: 1280, height: 800 } as const;
const DEMO_END = { width: 1920, height: 600 } as const;

const BUDGET = {
  connectMs: 30_000,
  mediaMs: 30_000,
  uiMs: 12_000,
  holdMs: 2_000,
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
const identities = { a: '', b: '' };
const mediaStats: Record<string, unknown> = {};
const audioEvidence: Record<string, unknown> = {};
const uiEvidence: Record<string, unknown> = {};
let flowError: string | null = null;

function check(name: string, pass: boolean, measured: unknown = null, detail?: string): boolean {
  const entry: Assertion = { name, pass: Boolean(pass), measured, ...(detail ? { detail } : {}) };
  assertions.push(entry);
  const printable = measured === null || measured === undefined ? '' : ` ${truncate(JSON.stringify(measured), 160)}`;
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
  intervalMs = 150,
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
    console.error(`[record] failed to start ${command}: ${error.message}`);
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
  console.warn(`[record] ${label} did not exit after kill; forcing it down`);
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
let contextA: BrowserContext | undefined;
let contextB: BrowserContext | undefined;
let pageA: Page | undefined;
let pageB: Page | undefined;
let videoA: Video | undefined;
let videoB: Video | undefined;
let videosSaved = false;

const PC_COLLECTOR_SCRIPT = `
(() => {
  // tsx/esbuild keepNames helpers can leak into serialized evaluate callbacks.
  globalThis.__name = globalThis.__name || ((target) => target);
  const Native = window.RTCPeerConnection;
  if (!Native) return;
  window.__loomaPcs = [];
  const Wrapped = function (...args) {
    const pc = new Native(...args);
    window.__loomaPcs.push(pc);
    return pc;
  };
  Wrapped.prototype = Native.prototype;
  try { Object.setPrototypeOf(Wrapped, Native); } catch {}
  window.RTCPeerConnection = Wrapped;
})();
`;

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
      `[record] bundled Chromium did not launch (${errorText(bundledError).split('\n')[0]}); trying system Chrome`,
    );
    try {
      return await chromium.launch({ headless: true, channel: 'chrome', args });
    } catch (chromeError) {
      throw new Error(
        `Could not launch Chromium or system Chrome. Run "pnpm exec playwright install chromium" and retry.\n` +
          `bundled: ${errorText(bundledError)}\nchrome: ${errorText(chromeError)}`,
      );
    }
  }
}

async function makeContext(role: 'a' | 'b'): Promise<BrowserContext> {
  if (!browser) throw new Error('Browser is not running');
  const rawDir = join(RECORDING_DIR, role === 'a' ? 'raw-a' : 'raw-b');
  mkdirSync(rawDir, { recursive: true });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    recordVideo: { dir: rawDir, size: VIEWPORT },
  });
  await context.grantPermissions(['camera', 'microphone', 'clipboard-read', 'clipboard-write'], {
    origin: BASE_URL,
  });
  await context.addInitScript({ content: PC_COLLECTOR_SCRIPT });
  return context;
}

async function finalizeBrowser(): Promise<void> {
  // saveAs must be requested while the page/context is still alive; it resolves
  // once closing the context flushes the recording.
  const saves: Promise<void>[] = [];
  if (!videosSaved) {
    videosSaved = true;
    for (const [video, target, label] of [
      [videoA, TAB_A_VIDEO, 'tab A'],
      [videoB, TAB_B_VIDEO, 'tab B'],
    ] as const) {
      if (!video) continue;
      saves.push(
        video
          .saveAs(target)
          .then(() => {
            console.log(`[record] saved ${label} recording → ${target}`);
          })
          .catch((error) => {
            console.warn(`[record] could not save ${label} recording: ${errorText(error)}`);
          }),
      );
    }
  }
  if (contextA || contextB || browser) {
    // Closing contexts flushes the WebM recordings for both pages.
    if (contextA) await contextA.close().catch(() => undefined);
    if (contextB) await contextB.close().catch(() => undefined);
    if (browser) await browser.close().catch(() => undefined);
    contextA = undefined;
    contextB = undefined;
    browser = undefined;
    pageA = undefined;
    pageB = undefined;
  }
  await Promise.all(saves);
}

// ---------------------------------------------------------------------------
// Page probes
// ---------------------------------------------------------------------------

interface InboundVideoStats {
  bytesReceived: number;
  framesDecoded: number;
  framesPerSecond: number;
  packetsReceived: number;
  framesDropped: number;
  keyFramesDecoded: number;
  width: number;
  height: number;
}

interface InboundAudioStats {
  bytesReceived: number;
  packetsReceived: number;
  totalAudioEnergy: number;
  totalSamplesReceived: number;
  audioLevel: number;
}

interface MediaSample {
  pcs: number;
  activePairs: number;
  connectionStates: string[];
  inboundVideo: InboundVideoStats;
  inboundAudio: InboundAudioStats;
  outboundVideo: { framesEncoded: number; bytesSent: number; framesPerSecond: number };
  outboundAudio: { bytesSent: number; packetsSent: number };
}

async function sampleMedia(page: Page): Promise<MediaSample> {
  return page.evaluate(async () => {
    const w = window as unknown as { __loomaPcs?: RTCPeerConnection[] };
    const pcs = w.__loomaPcs ?? [];
    const empty = {
      pcs: pcs.length,
      activePairs: 0,
      connectionStates: pcs.map((pc) => pc.connectionState),
      inboundVideo: {
        bytesReceived: 0,
        framesDecoded: 0,
        framesPerSecond: 0,
        packetsReceived: 0,
        framesDropped: 0,
        keyFramesDecoded: 0,
        width: 0,
        height: 0,
      },
      inboundAudio: {
        bytesReceived: 0,
        packetsReceived: 0,
        totalAudioEnergy: 0,
        totalSamplesReceived: 0,
        audioLevel: 0,
      },
      outboundVideo: { framesEncoded: 0, bytesSent: 0, framesPerSecond: 0 },
      outboundAudio: { bytesSent: 0, packetsSent: 0 },
    };
    if (pcs.length === 0) return empty;
    let activePairs = 0;
    for (const pc of pcs) {
      if (pc.connectionState === 'connected') activePairs += 1;
      const report = await pc.getStats();
      report.forEach((entry) => {
        const r = entry as unknown as Record<string, unknown>;
        const num = (key: string): number => {
          const value = r[key];
          return typeof value === 'number' && Number.isFinite(value) ? value : 0;
        };
        const kind = String(r.kind ?? r.mediaType ?? '');
        if (r.type === 'inbound-rtp') {
          if (kind === 'video') {
            empty.inboundVideo.bytesReceived += num('bytesReceived');
            empty.inboundVideo.framesDecoded += num('framesDecoded');
            empty.inboundVideo.packetsReceived += num('packetsReceived');
            empty.inboundVideo.framesDropped += num('framesDropped');
            empty.inboundVideo.keyFramesDecoded += num('keyFramesDecoded');
            empty.inboundVideo.framesPerSecond = Math.max(empty.inboundVideo.framesPerSecond, num('framesPerSecond'));
            if (num('frameWidth') > 0) empty.inboundVideo.width = num('frameWidth');
            if (num('frameHeight') > 0) empty.inboundVideo.height = num('frameHeight');
          } else if (kind === 'audio') {
            empty.inboundAudio.bytesReceived += num('bytesReceived');
            empty.inboundAudio.packetsReceived += num('packetsReceived');
            empty.inboundAudio.totalAudioEnergy += num('totalAudioEnergy');
            empty.inboundAudio.totalSamplesReceived += num('totalSamplesReceived');
            empty.inboundAudio.audioLevel = Math.max(empty.inboundAudio.audioLevel, num('audioLevel'));
          }
        } else if (r.type === 'outbound-rtp') {
          if (kind === 'video') {
            empty.outboundVideo.framesEncoded += num('framesEncoded');
            empty.outboundVideo.bytesSent += num('bytesSent');
            empty.outboundVideo.framesPerSecond = Math.max(empty.outboundVideo.framesPerSecond, num('framesPerSecond'));
          } else if (kind === 'audio') {
            empty.outboundAudio.bytesSent += num('bytesSent');
            empty.outboundAudio.packetsSent += num('packetsSent');
          }
        }
      });
    }
    empty.activePairs = activePairs;
    return empty;
  });
}

async function remoteVideoState(page: Page, remoteName: string) {
  const selector = `[data-testid="remote-tile"][data-name="${remoteName}"] [data-testid="remote-video"]`;
  return page.evaluate((sel) => {
    const video = document.querySelector(sel) as HTMLVideoElement | null;
    if (!video) return null;
    const rect = video.getBoundingClientRect();
    const style = getComputedStyle(video);
    return {
      found: true,
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
      readyState: video.readyState,
      paused: video.paused,
      currentTime: video.currentTime,
      opacity: style.opacity,
      visible:
        rect.width > 1 &&
        rect.height > 1 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity) > 0,
      hasStream: video.srcObject instanceof MediaStream,
    };
  }, selector);
}

interface AudioProbe {
  found: boolean;
  live: boolean;
  trackCount: number;
  trackReadyState: string | null;
  trackMuted: boolean | null;
  trackEnabled: boolean | null;
  elementMuted: boolean;
  elementPaused: boolean;
  elementVolume: number;
  elementReadyState: number;
  currentTimeBefore: number;
  currentTimeAfter: number;
  currentTimeAdvancing: boolean;
  srcObjectIsMediaStream: boolean;
}

async function sampleRemoteAudio(page: Page, observeMs = 700): Promise<AudioProbe> {
  return page.evaluate(async (ms) => {
    const el = document.querySelector('audio[data-testid="remote-audio"]') as HTMLAudioElement | null;
    if (!el) {
      return {
        found: false,
        live: false,
        trackCount: 0,
        trackReadyState: null,
        trackMuted: null,
        trackEnabled: null,
        elementMuted: false,
        elementPaused: true,
        elementVolume: 0,
        elementReadyState: 0,
        currentTimeBefore: 0,
        currentTimeAfter: 0,
        currentTimeAdvancing: false,
        srcObjectIsMediaStream: false,
      };
    }
    const stream = el.srcObject instanceof MediaStream ? el.srcObject : null;
    const tracks = stream ? stream.getAudioTracks() : [];
    const track = tracks[0] ?? null;
    const before = el.currentTime;
    await new Promise((resolveWait) => setTimeout(resolveWait, ms));
    const after = el.currentTime;
    return {
      found: true,
      live: Boolean(track) && track!.readyState === 'live' && track!.enabled && track!.muted === false,
      trackCount: tracks.length,
      trackReadyState: track?.readyState ?? null,
      trackMuted: track?.muted ?? null,
      trackEnabled: track?.enabled ?? null,
      elementMuted: el.muted,
      elementPaused: el.paused,
      elementVolume: el.volume,
      elementReadyState: el.readyState,
      currentTimeBefore: before,
      currentTimeAfter: after,
      currentTimeAdvancing: after > before + 0.05,
      srcObjectIsMediaStream: stream !== null,
    };
  }, observeMs);
}

async function buttonState(page: Page, testId: string) {
  const locator = page.getByTestId(testId);
  return {
    text: (await locator.innerText()).replace(/\s+/g, ' ').trim(),
    dataState: await locator.getAttribute('data-state'),
    ariaPressed: await locator.getAttribute('aria-pressed'),
    disabled: await locator.isDisabled(),
  };
}

async function logSnapshot(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="log-panel"]') as HTMLElement | null;
    const panelRect = panel?.getBoundingClientRect();
    const entries = Array.from(document.querySelectorAll('[data-testid="log-entry"]'));
    const visibleEntries = panelRect
      ? entries.filter((entry) => {
          const rect = entry.getBoundingClientRect();
          return (
            rect.height > 0 && rect.bottom > panelRect.top && rect.top < panelRect.bottom && rect.right > panelRect.left
          );
        })
      : [];
    return {
      present: Boolean(panel && panelRect && panelRect.width > 50 && panelRect.height > 50),
      panelRect: panelRect
        ? { x: Math.round(panelRect.x), y: Math.round(panelRect.y), w: Math.round(panelRect.width), h: Math.round(panelRect.height) }
        : null,
      total: entries.length,
      visibleCount: visibleEntries.length,
      visibleTypes: visibleEntries.map((entry) => entry.getAttribute('data-event-type') ?? ''),
      allTypes: entries.map((entry) => entry.getAttribute('data-event-type') ?? ''),
      countLabel: document.querySelector('[data-testid="log-count"]')?.textContent?.trim() ?? '',
    };
  });
}

async function shot(page: Page, filename: string): Promise<void> {
  const target = join(SCREENSHOTS_DIR, filename);
  await page.screenshot({ path: target, fullPage: false });
  screenshots.push(target);
  console.log(`[record] screenshot ${filename}`);
}

async function waitFonts(page: Page): Promise<void> {
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
}

// ---------------------------------------------------------------------------
// Scenario
// ---------------------------------------------------------------------------

async function runScenario(): Promise<void> {
  // ---- Launch browser and two recorded pages -----------------------------
  browser = await launchBrowser();
  contextA = await makeContext('a');
  contextB = await makeContext('b');
  const tabA = await contextA.newPage();
  const tabB = await contextB.newPage();
  pageA = tabA;
  pageB = tabB;
  videoA = tabA.video() ?? undefined;
  videoB = tabB.video() ?? undefined;
  tabA.on('pageerror', (error) => console.warn(`[record] page A error: ${error.message}`));
  tabB.on('pageerror', (error) => console.warn(`[record] page B error: ${error.message}`));
  tabA.on('console', (message) => {
    if (message.type() === 'error') console.warn(`[record] page A console.error: ${message.text()}`);
  });
  tabB.on('console', (message) => {
    if (message.type() === 'error') console.warn(`[record] page B console.error: ${message.text()}`);
  });

  // ---- Tab A: lobby, fill, join ------------------------------------------
  await tabA.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await tabA.getByTestId('lobby-room').waitFor({ state: 'visible', timeout: 10_000 });
  await waitFonts(tabA);
  await sleep(500);
  await shot(tabA, '00-lobby.png');
  const lobbyLayout = await tabA.evaluate(() => {
    const room = document.querySelector('[data-testid="lobby-room"]') as HTMLElement | null;
    const name = document.querySelector('[data-testid="lobby-name"]') as HTMLElement | null;
    const joinButton = document.querySelector('[data-testid="lobby-join"]') as HTMLElement | null;
    const rect = (el: HTMLElement | null) => (el ? el.getBoundingClientRect() : null);
    const inViewport = (el: HTMLElement | null) => {
      const r = rect(el);
      return Boolean(r && r.width > 40 && r.height > 20 && r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth);
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      roomInput: inViewport(room),
      nameInput: inViewport(name),
      joinButton: inViewport(joinButton),
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
  check(
    'lobby.layout.visible-in-viewport',
    lobbyLayout.roomInput && lobbyLayout.nameInput && lobbyLayout.joinButton && !lobbyLayout.horizontalOverflow,
    lobbyLayout,
  );

  // Lobby validation feedback for an invalid room code.
  await tabA.getByTestId('lobby-room').fill('Bad Room');
  const roomValueAfterLowercase = await tabA.getByTestId('lobby-room').inputValue();
  await tabA.getByTestId('lobby-room').fill('looma demo');
  await tabA.getByTestId('lobby-join').click();
  const lobbyError = await tabA.getByTestId('lobby-error').innerText();
  check(
    'lobby.validation.invalid-room-message',
    lobbyError.toLowerCase().includes('room code') && roomValueAfterLowercase === 'bad room',
    { lobbyError: lobbyError.trim(), roomValueAfterLowercase },
  );

  await tabA.getByTestId('lobby-room').fill(ROOM);
  await tabA.getByTestId('lobby-name').fill('Maya');
  await sleep(350);
  await tabA.getByTestId('lobby-join').click();

  // ---- Tab B: query prefill, fill name, join -----------------------------
  await tabB.goto(`${BASE_URL}/?room=${ROOM}`, { waitUntil: 'domcontentloaded' });
  await tabB.getByTestId('lobby-room').waitFor({ state: 'visible', timeout: 10_000 });
  await waitFonts(tabB);
  const prefilledRoom = await tabB.getByTestId('lobby-room').inputValue();
  check('lobby.query-prefill.room', prefilledRoom === ROOM, { prefilledRoom });
  await tabB.getByTestId('lobby-name').fill('Jonah');
  await sleep(350);
  await tabB.getByTestId('lobby-join').click();

  // ---- Both connected ----------------------------------------------------
  for (const [label, page] of [
    ['Maya', tabA],
    ['Jonah', tabB],
  ] as const) {
    await waitFor(
      async () => (await page.getByTestId('connection-state').getAttribute('data-state')) === 'connected',
      BUDGET.connectMs,
      `${label} connection state "connected"`,
      200,
    );
  }

  const urlAfterJoinA = new URL(tabA.url());
  check(
    'lobby.join.updates-url',
    urlAfterJoinA.searchParams.get('room') === ROOM && urlAfterJoinA.searchParams.get('name') === 'Maya',
    { search: urlAfterJoinA.search },
  );

  await waitFor(
    async () => (await tabA.locator('[data-testid="remote-tile"]').count()) === 1,
    BUDGET.uiMs,
    'tab A remote tile',
  );
  await waitFor(
    async () => (await tabB.locator('[data-testid="remote-tile"]').count()) === 1,
    BUDGET.uiMs,
    'tab B remote tile',
  );

  const tileA = {
    name: await tabA.getByTestId('remote-tile').getAttribute('data-name'),
    text: (await tabA.getByTestId('remote-tile').innerText()).replace(/\s+/g, ' ').trim(),
  };
  const tileB = {
    name: await tabB.getByTestId('remote-tile').getAttribute('data-name'),
    text: (await tabB.getByTestId('remote-tile').innerText()).replace(/\s+/g, ' ').trim(),
  };
  check('ui.tabA.sees-jonah-name', tileA.name === 'Jonah' && tileA.text.includes('Jonah'), tileA);
  check('ui.tabB.sees-maya-name', tileB.name === 'Maya' && tileB.text.includes('Maya'), tileB);

  identities.a = (await tabA.getByTestId('local-tile').getAttribute('data-identity')) ?? '';
  identities.b = (await tabB.getByTestId('local-tile').getAttribute('data-identity')) ?? '';
  const identityPattern = /^p_[0-9a-f]{16}$/;
  check(
    'identity.opaque-and-distinct',
    identityPattern.test(identities.a) && identityPattern.test(identities.b) && identities.a !== identities.b,
    { maya: identities.a, jonah: identities.b },
  );

  const countA = (await tabA.getByTestId('participant-count').innerText()).replace(/\s+/g, ' ').trim();
  const countB = (await tabB.getByTestId('participant-count').innerText()).replace(/\s+/g, ' ').trim();
  const codeA = (await tabA.getByTestId('room-code').innerText()).trim();
  check('ui.participant-count-and-room', countA === '2 in room' && countB === '2 in room' && codeA === ROOM, {
    countA,
    countB,
    codeA,
  });

  // Wait for remote video elements to decode frames and audio bytes to flow.
  const videoSelectorA = `[data-testid="remote-tile"][data-name="Jonah"] [data-testid="remote-video"]`;
  const videoSelectorB = `[data-testid="remote-tile"][data-name="Maya"] [data-testid="remote-video"]`;
  for (const [label, page, selector] of [
    ['tab A', tabA, videoSelectorA],
    ['tab B', tabB, videoSelectorB],
  ] as const) {
    await page.waitForFunction(
      (sel) => {
        const video = document.querySelector(sel as string) as HTMLVideoElement | null;
        return Boolean(video && video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2 && !video.paused);
      },
      selector,
      { timeout: BUDGET.mediaMs },
    );
    await waitFor(
      async () => {
        const sample = await sampleMedia(page);
        return sample.inboundVideo.framesDecoded > 0 && sample.inboundAudio.bytesReceived > 0;
      },
      BUDGET.mediaMs,
      `${label} inbound video frames and audio bytes`,
      250,
    );
    await waitFor(
      async () => {
        const audio = await sampleRemoteAudio(page, 120);
        return audio.found && audio.live && !audio.elementMuted && !audio.elementPaused;
      },
      BUDGET.uiMs,
      `${label} remote audio attached and playing`,
      250,
    );
  }

  await sleep(600);
  await shot(tabA, '01-connected-maya.png');
  await shot(tabB, '02-connected-jonah.png');

  // ---- Baseline media stats (two samples, growth required) ---------------
  const baseline: Record<string, { t0: MediaSample; t1: MediaSample }> = {};
  for (const [key, label, page] of [
    ['tabA', 'tab A', tabA],
    ['tabB', 'tab B', tabB],
  ] as const) {
    const t0 = await sampleMedia(page);
    await sleep(2300);
    const t1 = await sampleMedia(page);
    baseline[key] = { t0, t1 };
    check(
      `media.${key}.remote-video.framesDecoded`,
      t0.inboundVideo.framesDecoded > 0 && t1.inboundVideo.framesDecoded > t0.inboundVideo.framesDecoded,
      {
        before: t0.inboundVideo.framesDecoded,
        after: t1.inboundVideo.framesDecoded,
        delta: t1.inboundVideo.framesDecoded - t0.inboundVideo.framesDecoded,
        fps: t1.inboundVideo.framesPerSecond,
        size: `${t1.inboundVideo.width}x${t1.inboundVideo.height}`,
      },
    );
    check(
      `media.${key}.remote-audio.bytesReceived`,
      t0.inboundAudio.bytesReceived > 0 && t1.inboundAudio.bytesReceived > t0.inboundAudio.bytesReceived,
      {
        before: t0.inboundAudio.bytesReceived,
        after: t1.inboundAudio.bytesReceived,
        delta: t1.inboundAudio.bytesReceived - t0.inboundAudio.bytesReceived,
        audioLevelAtSample: t1.inboundAudio.audioLevel,
        totalAudioEnergy: t1.inboundAudio.totalAudioEnergy,
      },
    );
    check(
      `media.${key}.stats.active-peer-connection`,
      t1.activePairs >= 1 && t1.inboundVideo.width > 0 && t1.inboundVideo.height > 0,
      { pcs: t1.pcs, activePairs: t1.activePairs, states: t1.connectionStates },
    );
  }
  mediaStats.baseline = baseline;

  // ---- Remote video element + audio element detail -----------------------
  for (const [key, label, page, remoteName] of [
    ['tabA', 'tab A', tabA, 'Jonah'],
    ['tabB', 'tab B', tabB, 'Maya'],
  ] as const) {
    const video = await remoteVideoState(page, remoteName);
    check(
      `ui.${key}.remote-video-element`,
      Boolean(video && video.videoWidth > 0 && video.readyState >= 2 && video.visible && !video.paused),
      video,
    );

    const audioBefore = await sampleMedia(page);
    const audio = await sampleRemoteAudio(page, 900);
    const audioAfter = await sampleMedia(page);
    audioEvidence[key] = { element: audio, audioBytesBefore: audioBefore.inboundAudio.bytesReceived, audioBytesAfter: audioAfter.inboundAudio.bytesReceived };
    check(
      `audio.${key}.element-live-and-advancing`,
      audio.found &&
        audio.live &&
        audio.trackReadyState === 'live' &&
        audio.trackMuted === false &&
        audio.elementMuted === false &&
        audio.elementPaused === false &&
        audio.srcObjectIsMediaStream &&
        audio.currentTimeAdvancing &&
        audioAfter.inboundAudio.bytesReceived > audioBefore.inboundAudio.bytesReceived,
      audio,
    );
  }

  // ---- Mute toggle on tab A, observed on tab B ---------------------------
  const muteBefore = await buttonState(tabA, 'mute-button');
  check(
    'ui.mute-button.initial',
    muteBefore.text === 'Mute microphone' && muteBefore.dataState === 'on' && muteBefore.ariaPressed === 'false',
    muteBefore,
  );

  await tabA.getByTestId('mute-button').click();
  await waitFor(
    async () => {
      const state = await buttonState(tabA, 'mute-button');
      return state.dataState === 'off' && state.text === 'Unmute microphone' && state.ariaPressed === 'true' ? state : null;
    },
    BUDGET.uiMs,
    'tab A mute button to show Unmute microphone',
  );
  const mutedBtnA = await buttonState(tabA, 'mute-button');
  const localBadgeA = await tabA.getByTestId('local-mute-badge').waitFor({ state: 'visible', timeout: BUDGET.uiMs }).then(() => true);
  await tabB.getByTestId('remote-mute-badge').waitFor({ state: 'visible', timeout: BUDGET.uiMs });
  const remoteBadgeB = {
    text: (await tabB.getByTestId('remote-mute-badge').innerText()).replace(/\s+/g, ' ').trim(),
    tileMuted: await tabB.getByTestId('remote-tile').getAttribute('data-muted'),
  };
  const mutedLogA = await logSnapshot(tabA);
  const mutedLogB = await logSnapshot(tabB);
  check(
    'ui.mute-button.after-mute',
    mutedBtnA.dataState === 'off' && mutedBtnA.text === 'Unmute microphone',
    mutedBtnA,
  );
  check('ui.tabA.local-mute-badge', localBadgeA, { visible: localBadgeA });
  check(
    'ui.tabB.remote-mute-badge',
    remoteBadgeB.text === 'Muted' && remoteBadgeB.tileMuted === 'true',
    remoteBadgeB,
  );
  check(
    'log.tabA.mute-applied-visible',
    mutedLogA.allTypes.includes('media.mute_applied') && mutedLogA.present,
    { total: mutedLogA.total, visibleCount: mutedLogA.visibleCount },
  );
  check(
    'log.tabB.remote-track-muted-visible',
    mutedLogB.allTypes.includes('track.muted') && mutedLogB.present,
    { total: mutedLogB.total, visibleCount: mutedLogB.visibleCount },
  );

  const mutedStatsB0 = await sampleMedia(tabB);
  await sleep(BUDGET.holdMs);
  const mutedStatsB1 = await sampleMedia(tabB);
  mediaStats.duringMute = { tabB: { t0: mutedStatsB0, t1: mutedStatsB1 } };
  await shot(tabA, '03-muted-maya.png');
  await shot(tabB, '04-muted-jonah.png');

  // Unmute.
  await tabA.getByTestId('mute-button').click();
  await waitFor(
    async () => {
      const state = await buttonState(tabA, 'mute-button');
      return state.dataState === 'on' && state.text === 'Mute microphone' && state.ariaPressed === 'false' ? state : null;
    },
    BUDGET.uiMs,
    'tab A mute button to show Mute microphone',
  );
  await tabB.getByTestId('remote-mute-badge').waitFor({ state: 'detached', timeout: BUDGET.uiMs });
  const unmutedBtnA = await buttonState(tabA, 'mute-button');
  const badgeGone = (await tabB.getByTestId('remote-mute-badge').count()) === 0;
  check('ui.mute-button.after-unmute', unmutedBtnA.text === 'Mute microphone' && unmutedBtnA.dataState === 'on', unmutedBtnA);
  check('ui.tabB.remote-mute-badge-clears', badgeGone, { badgeCount: await tabB.getByTestId('remote-mute-badge').count() });
  await sleep(700);
  const postUnmuteAudioB0 = await sampleMedia(tabB);
  const postUnmuteAudio = await sampleRemoteAudio(tabB, 1100);
  const postUnmuteAudioB1 = await sampleMedia(tabB);
  mediaStats.afterUnmute = { tabB: { t0: postUnmuteAudioB0, t1: postUnmuteAudioB1 }, audio: postUnmuteAudio };
  check(
    'audio.tabB.live-after-unmute',
    postUnmuteAudio.live &&
      postUnmuteAudio.elementMuted === false &&
      postUnmuteAudio.elementPaused === false &&
      postUnmuteAudio.currentTimeAdvancing &&
      postUnmuteAudioB1.inboundAudio.bytesReceived > postUnmuteAudioB0.inboundAudio.bytesReceived,
    {
      audio: postUnmuteAudio,
      bytesBefore: postUnmuteAudioB0.inboundAudio.bytesReceived,
      bytesAfter: postUnmuteAudioB1.inboundAudio.bytesReceived,
    },
  );

  // ---- Camera toggle off on tab A, observed on tab B ---------------------
  const cameraBefore = await buttonState(tabA, 'camera-button');
  check(
    'ui.camera-button.initial',
    cameraBefore.text === 'Turn camera off' && cameraBefore.dataState === 'on',
    cameraBefore,
  );

  const camBeforeStatsB = await sampleMedia(tabB);
  await tabA.getByTestId('camera-button').click();
  await waitFor(
    async () => {
      const state = await buttonState(tabA, 'camera-button');
      return state.dataState === 'off' && state.text === 'Turn camera on' && state.ariaPressed === 'true' ? state : null;
    },
    BUDGET.uiMs,
    'tab A camera button to show Turn camera on',
  );
  await tabB.getByTestId('remote-camera-off').waitFor({ state: 'visible', timeout: BUDGET.uiMs });
  // The tile fades its video out; wait for the 180ms transition to settle.
  await tabB.waitForFunction(
    (sel) => {
      const video = document.querySelector(sel as string) as HTMLVideoElement | null;
      if (!video) return true;
      const style = getComputedStyle(video);
      return Number(style.opacity) <= 0.01 || style.display === 'none' || style.visibility === 'hidden';
    },
    videoSelectorB,
    { timeout: 3_000 },
  );
  const cameraOffPlaceholder = {
    text: (await tabB.getByTestId('remote-camera-off').innerText()).replace(/\s+/g, ' ').trim(),
    tileCameraOff: await tabB.getByTestId('remote-tile').getAttribute('data-camera-off'),
    video: await remoteVideoState(tabB, 'Maya'),
    localPlaceholderA: await tabA.getByTestId('local-camera-off').isVisible(),
  };
  const cameraOffLogB = await logSnapshot(tabB);
  check(
    'ui.tabB.camera-off-placeholder',
    cameraOffPlaceholder.text.includes('Camera off') &&
      cameraOffPlaceholder.text.includes('M') &&
      cameraOffPlaceholder.tileCameraOff === 'true' &&
      cameraOffPlaceholder.video !== null &&
      cameraOffPlaceholder.video.visible === false,
    cameraOffPlaceholder,
  );
  check(
    'ui.tabA.local-camera-off-placeholder',
    cameraOffPlaceholder.localPlaceholderA &&
      (await buttonState(tabA, 'camera-button')).text === 'Turn camera on',
    { localPlaceholderA: cameraOffPlaceholder.localPlaceholderA },
  );
  check(
    'log.tabB.camera-muted-visible',
    cameraOffLogB.allTypes.includes('track.muted') && cameraOffLogB.present,
    { total: cameraOffLogB.total, counts: countTypes(cameraOffLogB.allTypes) },
  );

  // Hold camera-off for the video, with audio still flowing the whole time.
  await sleep(1000);
  const cameraOffStats0 = await sampleMedia(tabB);
  await sleep(1200);
  const cameraOffAudio = await sampleRemoteAudio(tabB, 600);
  const cameraOffStats1 = await sampleMedia(tabB);
  mediaStats.cameraOff = {
    tabA: await sampleMedia(tabA),
    tabB: { before: camBeforeStatsB, t0: cameraOffStats0, t1: cameraOffStats1 },
    audio: cameraOffAudio,
  };
  check(
    'media.tabB.audio-continues-while-camera-off',
    cameraOffAudio.found &&
      cameraOffAudio.live &&
      cameraOffAudio.elementPaused === false &&
      cameraOffAudio.currentTimeAdvancing &&
      cameraOffStats1.inboundAudio.bytesReceived > cameraOffStats0.inboundAudio.bytesReceived,
    {
      audio: cameraOffAudio,
      audioBytesBefore: cameraOffStats0.inboundAudio.bytesReceived,
      audioBytesAfter: cameraOffStats1.inboundAudio.bytesReceived,
      framesDecodedBefore: cameraOffStats0.inboundVideo.framesDecoded,
      framesDecodedAfter: cameraOffStats1.inboundVideo.framesDecoded,
    },
  );
  await shot(tabA, '05-camera-off-maya.png');
  await shot(tabB, '06-camera-off-jonah.png');

  // Turn camera back on.
  await tabA.getByTestId('camera-button').click();
  await waitFor(
    async () => {
      const state = await buttonState(tabA, 'camera-button');
      return state.dataState === 'on' && state.text === 'Turn camera off' && state.ariaPressed === 'false' ? state : null;
    },
    BUDGET.uiMs,
    'tab A camera button to show Turn camera off',
  );
  await tabB.getByTestId('remote-camera-off').waitFor({ state: 'detached', timeout: BUDGET.uiMs });
  await tabB.waitForFunction(
    (sel) => {
      const video = document.querySelector(sel as string) as HTMLVideoElement | null;
      return Boolean(video && video.videoWidth > 0 && video.readyState >= 2 && !video.paused);
    },
    videoSelectorB,
    { timeout: BUDGET.mediaMs },
  );
  await sleep(500);
  const cameraOn0 = await sampleMedia(tabB);
  const cameraOnVideo0 = await remoteVideoState(tabB, 'Maya');
  await sleep(2300);
  const cameraOn1 = await sampleMedia(tabB);
  const cameraOnVideo1 = await remoteVideoState(tabB, 'Maya');
  const cameraOnButtonA = await buttonState(tabA, 'camera-button');
  mediaStats.afterCameraOn = {
    tabB: { t0: cameraOn0, t1: cameraOn1 },
    video: { t0: cameraOnVideo0, t1: cameraOnVideo1 },
  };
  check(
    'ui.camera-button.after-camera-on',
    cameraOnButtonA.text === 'Turn camera off' && cameraOnButtonA.dataState === 'on',
    cameraOnButtonA,
  );
  check('ui.tabB.remote-camera-off-clears', (await tabB.getByTestId('remote-camera-off').count()) === 0, {
    placeholderCount: await tabB.getByTestId('remote-camera-off').count(),
    tileCameraOff: await tabB.getByTestId('remote-tile').getAttribute('data-camera-off'),
  });
  check(
    'media.tabB.remote-video.frames-resume-after-camera-on',
    cameraOn0.inboundVideo.framesDecoded > 0 &&
      cameraOn1.inboundVideo.framesDecoded > cameraOn0.inboundVideo.framesDecoded &&
      cameraOn1.inboundVideo.framesDecoded > cameraOffStats1.inboundVideo.framesDecoded &&
      Boolean(cameraOnVideo1 && cameraOnVideo1.visible && cameraOnVideo1.videoWidth > 0),
    {
      cameraOffLastFrames: cameraOffStats1.inboundVideo.framesDecoded,
      before: cameraOn0.inboundVideo.framesDecoded,
      after: cameraOn1.inboundVideo.framesDecoded,
      delta: cameraOn1.inboundVideo.framesDecoded - cameraOn0.inboundVideo.framesDecoded,
      fps: cameraOn1.inboundVideo.framesPerSecond,
      video: cameraOnVideo1,
    },
  );
  await shot(tabA, '07-camera-back-on-maya.png');
  await shot(tabB, '08-camera-back-on-jonah.png');

  // ---- Copy invite link feedback -----------------------------------------
  await tabA.getByTestId('copy-link-button').click();
  const copyFeedback = await waitFor(
    async () => {
      const feedback = (await tabA.getByTestId('copy-link-feedback').innerText()).trim();
      const buttonText = (await tabA.getByTestId('copy-link-button').innerText()).trim();
      return feedback.length > 0 ? { feedback, buttonText } : null;
    },
    BUDGET.uiMs,
    'copy link feedback',
    100,
  );
  let clipboardText = '';
  try {
    clipboardText = await tabA.evaluate(() => navigator.clipboard.readText());
  } catch {
    clipboardText = '';
  }
  uiEvidence.copyLink = { ...copyFeedback, clipboardText };
  check(
    'ui.copy-link.feedback',
    copyFeedback.feedback.toLowerCase().includes('copied') && clipboardText === `${BASE_URL}/?room=${ROOM}`,
    { ...copyFeedback, clipboardText },
  );

  // ---- Log panel is visible and readable on both tabs --------------------
  const logA = await logSnapshot(tabA);
  const logB = await logSnapshot(tabB);
  uiEvidence.logs = { tabA: logA, tabB: logB };
  check(
    'log.tabA.panel-visible-with-events',
    logA.present && logA.visibleCount >= 3 && logA.total >= 10,
    { total: logA.total, visibleCount: logA.visibleCount, countLabel: logA.countLabel, lastTypes: logA.allTypes.slice(-6) },
  );
  check(
    'log.tabB.panel-visible-with-events',
    logB.present && logB.visibleCount >= 3 && logB.total >= 8,
    { total: logB.total, visibleCount: logB.visibleCount, countLabel: logB.countLabel, lastTypes: logB.allTypes.slice(-6) },
  );
  const expectedOnA = ['connection.state_changed', 'participant.joined', 'track.published', 'track.subscribed', 'media.mute_requested', 'media.mute_applied', 'media.camera_requested', 'media.camera_applied'];
  const expectedOnB = ['connection.state_changed', 'participant.joined', 'track.subscribed', 'track.muted', 'track.unmuted'];
  check(
    'log.tabA.expected-event-types',
    expectedOnA.every((type) => logA.allTypes.includes(type)),
    { missing: expectedOnA.filter((type) => !logA.allTypes.includes(type)), counts: countTypes(logA.allTypes) },
  );
  check(
    'log.tabB.expected-event-types',
    expectedOnB.every((type) => logB.allTypes.includes(type)),
    { missing: expectedOnB.filter((type) => !logB.allTypes.includes(type)), counts: countTypes(logB.allTypes) },
  );

  // ---- Leave flow: Jonah leaves, lobby returns, Maya sees him go ---------
  await tabB.getByTestId('leave-button').click();
  await tabB.getByTestId('lobby-room').waitFor({ state: 'visible', timeout: BUDGET.uiMs });
  const afterLeaveB = {
    lobbyVisible: await tabB.getByTestId('lobby-room').isVisible(),
    roomPrefill: await tabB.getByTestId('lobby-room').inputValue(),
    namePrefill: await tabB.getByTestId('lobby-name').inputValue(),
  };
  await waitFor(
    async () =>
      (await tabA.getByTestId('participant-count').innerText()).replace(/\s+/g, ' ').trim() === '1 in room' &&
      (await tabA.getByTestId('remote-tile').count()) === 0,
    BUDGET.uiMs,
    'tab A sees Jonah leave',
  );
  await sleep(500);
  const afterLeaveA = {
    count: (await tabA.getByTestId('participant-count').innerText()).replace(/\s+/g, ' ').trim(),
    remoteTiles: await tabA.getByTestId('remote-tile').count(),
    emptyState: await tabA.getByText('The room is', { exact: false }).isVisible().catch(() => false),
  };
  uiEvidence.leave = { tabB: afterLeaveB, tabA: afterLeaveA };
  check(
    'ui.leave.returns-to-lobby',
    afterLeaveB.lobbyVisible && afterLeaveB.roomPrefill === ROOM && afterLeaveB.namePrefill === 'Jonah',
    afterLeaveB,
  );
  check(
    'ui.leave.remote-sees-participant-drop',
    afterLeaveA.count === '1 in room' && afterLeaveA.remoteTiles === 0 && afterLeaveA.emptyState,
    afterLeaveA,
  );
  await shot(tabA, '09-after-jonah-leaves.png');

  // ---- Finalize recordings before log checks -----------------------------
  await finalizeBrowser();
  await sleep(600);
}

function countTypes(types: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const type of types) counts[type] = (counts[type] ?? 0) + 1;
  return counts;
}

// ---------------------------------------------------------------------------
// Signaling log assertions
// ---------------------------------------------------------------------------

function readJsonl(path: string): Array<Record<string, unknown>> {
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, 'utf8');
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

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
  const maya = identities.a;
  const jonah = identities.b;

  check(
    'events.jsonl.parseable',
    parseError === '' && events.length > 0,
    { lineCount: events.length, parseError: parseError || null },
  );
  check(
    'events.jsonl.shape',
    events.every((event) => {
      return (
        typeof event.ts === 'string' &&
        typeof event.actor === 'string' &&
        typeof event.room === 'string' &&
        typeof event.type === 'string' &&
        typeof event.detail === 'object' &&
        event.detail !== null
      );
    }),
    { sampleKeys: events[0] ? Object.keys(events[0]) : [] },
  );
  check(
    'events.jsonl.all-in-room',
    events.every((event) => event.room === ROOM || (typeOf(event) === 'token.rejected' && event.room === 'invalid')),
    { rooms: Array.from(new Set(events.map((event) => event.room))) },
  );

  const issued = events.filter((event) => typeOf(event) === 'token.issued');
  const requested = events.filter((event) => typeOf(event) === 'token.requested');
  const issuedNames = issued.map((event) => String(detailOf(event).name ?? '')).sort();
  const issuedActors = issued.map((event) => actorOf(event));
  check('events.token.requested-both', requested.length >= 2 && ['Maya', 'Jonah'].every((name) => requested.some((event) => detailOf(event).name === name)), {
    count: requested.length,
    names: requested.map((event) => detailOf(event).name),
  });
  check(
    'events.token.issued-both',
    issued.length === 2 &&
      issuedNames.join(',') === 'Jonah,Maya' &&
      issuedActors.includes(maya) &&
      issuedActors.includes(jonah) &&
      issued.every((event) => actorOf(event) === detailOf(event).identity) &&
      issued.every((event) => detailOf(event).ttlSeconds === 7200),
    {
      count: issued.length,
      names: issuedNames,
      actors: issuedActors,
      detailSample: issued[0] ? detailOf(issued[0]) : null,
    },
  );

  const rawHasJwt = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(rawEvents);
  check(
    'events.jsonl.no-jwt-or-secret',
    !rawHasJwt && !/devkey/.test(rawEvents) && !/"apiSecret"|LIVEKIT_API_SECRET/.test(rawEvents),
    { rawHasJwt, length: rawEvents.length },
  );

  for (const [label, identity, name] of [
    ['maya', maya, 'Maya'],
    ['jonah', jonah, 'Jonah'],
  ] as const) {
    const own = events.filter((event) => actorOf(event) === identity);
    check(
      `events.${label}.attributed-identity-and-name`,
      own.length > 0 && own.every((event) => detailOf(event).name === name),
      { identity, name, eventCount: own.length, types: countTypes(own.map(typeOf)) },
    );
    check(
      `events.${label}.connection-connected`,
      own.some((event) => typeOf(event) === 'connection.state_changed' && detailOf(event).state === 'connected'),
      own
        .filter((event) => typeOf(event) === 'connection.state_changed')
        .map((event) => ({ state: detailOf(event).state, previous: detailOf(event).previous })),
    );
    check(
      `events.${label}.participant-joined-local-and-remote`,
      own.some((event) => typeOf(event) === 'participant.joined' && detailOf(event).remote === false) &&
        own.some((event) => typeOf(event) === 'participant.joined' && detailOf(event).remote === true),
      own
        .filter((event) => typeOf(event) === 'participant.joined')
        .map((event) => ({ name: detailOf(event).name, remote: detailOf(event).remote })),
    );
    check(
      `events.${label}.track-published-mic-and-camera`,
      own.some((event) => typeOf(event) === 'track.published' && detailOf(event).source === 'microphone') &&
        own.some((event) => typeOf(event) === 'track.published' && detailOf(event).source === 'camera'),
      own
        .filter((event) => typeOf(event) === 'track.published')
        .map((event) => ({ kind: detailOf(event).kind, source: detailOf(event).source, trackSid: detailOf(event).trackSid })),
    );
    check(
      `events.${label}.track-subscribed-audio-and-video`,
      own.some((event) => typeOf(event) === 'track.subscribed' && detailOf(event).kind === 'audio') &&
        own.some((event) => typeOf(event) === 'track.subscribed' && detailOf(event).kind === 'video'),
      own
        .filter((event) => typeOf(event) === 'track.subscribed')
        .map((event) => ({
          kind: detailOf(event).kind,
          source: detailOf(event).source,
          from: detailOf(event).participantIdentity,
        })),
    );
  }

  // Maya's control-plane actions. Remote observations are attributed to the
  // participant the event is about (actor = Maya), not to the tab reporting it.
  const mayaEvents = events.filter((event) => actorOf(event) === maya);
  const mayaTypes = mayaEvents.map(typeOf);
  const muteSeq = mayaEvents
    .filter((event) => typeOf(event) === 'media.mute_requested' || typeOf(event) === 'media.mute_applied')
    .map((event) => `${typeOf(event)}:${String(detailOf(event).enabled)}`);
  const cameraSeq = mayaEvents
    .filter((event) => typeOf(event) === 'media.camera_requested' || typeOf(event) === 'media.camera_applied')
    .map((event) => `${typeOf(event)}:${String(detailOf(event).enabled)}`);
  check(
    'events.maya.mute-toggle-requested-and-applied',
    muteSeq.includes('media.mute_requested:false') &&
      muteSeq.includes('media.mute_applied:false') &&
      muteSeq.includes('media.mute_requested:true') &&
      muteSeq.includes('media.mute_applied:true'),
    muteSeq,
  );
  check(
    'events.maya.camera-toggle-requested-and-applied',
    cameraSeq.includes('media.camera_requested:false') &&
      cameraSeq.includes('media.camera_applied:false') &&
      cameraSeq.includes('media.camera_requested:true') &&
      cameraSeq.includes('media.camera_applied:true'),
    cameraSeq,
  );
  check(
    'events.maya.no-media-failures',
    !mayaTypes.includes('media.mute_failed') && !mayaTypes.includes('media.camera_failed') && !mayaTypes.includes('media.error'),
    { failures: mayaEvents.filter((event) => typeOf(event).endsWith('_failed') || typeOf(event) === 'media.error') },
  );

  // Jonah's tab observes Maya's control-plane changes. The client only emits
  // track.muted / track.unmuted for remote participants, so these prove the
  // far side saw each toggle (they are stored under Maya's actor id).
  const remoteMuted = mayaEvents.filter((event) => typeOf(event) === 'track.muted' && detailOf(event).source === 'microphone');
  const remoteUnmuted = mayaEvents.filter((event) => typeOf(event) === 'track.unmuted' && detailOf(event).source === 'microphone');
  const remoteCameraMuted = mayaEvents.filter((event) => typeOf(event) === 'track.muted' && detailOf(event).source === 'camera');
  const remoteCameraUnmuted = mayaEvents.filter((event) => typeOf(event) === 'track.unmuted' && detailOf(event).source === 'camera');
  check(
    'events.remote-tab.observes-maya-mute-and-unmute',
    remoteMuted.length >= 1 && remoteUnmuted.length >= 1,
    {
      muted: remoteMuted.map((event) => ({ kind: detailOf(event).kind, source: detailOf(event).source })),
      unmuted: remoteUnmuted.map((event) => ({ kind: detailOf(event).kind, source: detailOf(event).source })),
    },
  );
  check(
    'events.remote-tab.observes-maya-camera-off-and-on',
    remoteCameraMuted.length >= 1 && remoteCameraUnmuted.length >= 1,
    {
      cameraMuted: remoteCameraMuted.map((event) => ({ kind: detailOf(event).kind, source: detailOf(event).source })),
      cameraUnmuted: remoteCameraUnmuted.map((event) => ({ kind: detailOf(event).kind, source: detailOf(event).source })),
    },
  );

  // Jonah leaving is recorded on his own tab and observed on Maya's.
  const jonahEvents = events.filter((event) => actorOf(event) === jonah);
  check(
    'events.jonah.leave-and-observed-departure',
    jonahEvents.some((event) => typeOf(event) === 'room.left') &&
      jonahEvents.some((event) => typeOf(event) === 'participant.left' && detailOf(event).remote === true),
    {
      roomLeft: jonahEvents.filter((event) => typeOf(event) === 'room.left').length,
      participantLeft: jonahEvents
        .filter((event) => typeOf(event) === 'participant.left')
        .map((event) => ({ identity: detailOf(event).identity, remote: detailOf(event).remote })),
    },
  );
  const jonahDisconnected = jonahEvents.filter(
    (event) => typeOf(event) === 'connection.state_changed' && detailOf(event).state === 'disconnected',
  );
  const jonahDisconnectedDetail = jonahDisconnected[0] ? detailOf(jonahDisconnected[0]) : null;
  check(
    'events.jonah.leave-single-disconnected-with-reason',
    jonahDisconnected.length === 1 && typeof jonahDisconnectedDetail?.reason === 'string',
    { count: jonahDisconnected.length, detail: jonahDisconnectedDetail },
  );

  const allTypes = events.map(typeOf);
  const typeCounts = countTypes(allTypes);
  mediaStats.signaling = { typeCounts };

  // LiveKit server log.
  const livekitLog = existsSync(LIVEKIT_LOG) ? readFileSync(LIVEKIT_LOG, 'utf8') : '';
  const livekitLines = livekitLog.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const hasRoom = livekitLog.includes(ROOM);
  const hasMaya = maya.length > 0 && livekitLog.includes(maya);
  const hasJonah = jonah.length > 0 && livekitLog.includes(jonah);
  check(
    'livekit.log.exists-and-active',
    livekitLines.length > 20 && hasRoom,
    { lines: livekitLines.length, hasRoom, bytes: livekitLog.length },
  );
  check(
    'livekit.log.participants',
    hasMaya && hasJonah,
    { hasMaya, hasJonah },
  );
  check(
    'livekit.log.room-participant-track-activity',
    /participant/i.test(livekitLog) && /track/i.test(livekitLog) && /(publish|published|subscri)/i.test(livekitLog) && /(join|joined)/i.test(livekitLog),
    {
      participantMentions: (livekitLog.match(/participant/gi) ?? []).length,
      trackMentions: (livekitLog.match(/track/gi) ?? []).length,
      publishMentions: (livekitLog.match(/publish/gi) ?? []).length,
      roomMentions: (livekitLog.match(new RegExp(ROOM, 'g')) ?? []).length,
    },
  );
  const appServerLog = existsSync(APP_SERVER_LOG) ? readFileSync(APP_SERVER_LOG, 'utf8') : '';
  check(
    'server.log.no-secrets',
    !/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(appServerLog + livekitLog) &&
      !/devkey/.test(appServerLog) &&
      !/"apiSecret"/.test(appServerLog),
    { appServerLogLength: appServerLog.length, livekitLogLength: livekitLog.length },
  );
}

// ---------------------------------------------------------------------------
// Video assembly
// ---------------------------------------------------------------------------

function combineVideos(): void {
  if (!existsSync(TAB_A_VIDEO) || !existsSync(TAB_B_VIDEO)) {
    check('recording.webm-files', false, { tabA: existsSync(TAB_A_VIDEO), tabB: existsSync(TAB_B_VIDEO) });
    return;
  }
  const scaleW = DEMO_END.width / 2;
  const scaleH = DEMO_END.height;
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
      TAB_A_VIDEO,
      '-i',
      TAB_B_VIDEO,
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
      DEMO_MP4,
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
      DEMO_MP4,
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
    'recording.demo-mp4.ffprobe',
    probe.status === 0 &&
      stream.codec_name === 'h264' &&
      stream.width === DEMO_END.width &&
      stream.height === DEMO_END.height &&
      stream.pix_fmt === 'yuv420p' &&
      duration > 10 &&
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

  // Poster frame a few seconds into the joined room.
  const poster = spawnSync(
    'ffmpeg',
    ['-y', '-hide_banner', '-loglevel', 'error', '-ss', '6', '-i', DEMO_MP4, '-frames:v', '1', '-update', '1', POSTER_PNG],
    { cwd: ROOT, encoding: 'utf8' },
  );
  check('recording.poster', poster.status === 0 && existsSync(POSTER_PNG), { poster: POSTER_PNG, status: poster.status });
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

function writeSummary(): void {
  const git = gitInfo();
  const failed = assertions.filter((assertion) => !assertion.pass);
  const summary = {
    timestamp: new Date().toISOString(),
    commit: git,
    room: ROOM,
    participants: [
      { role: 'A', tab: 'Maya', name: 'Maya', identity: identities.a || null },
      { role: 'B', tab: 'Jonah', name: 'Jonah', identity: identities.b || null },
    ],
    environment: {
      node: process.version,
      platform: `${process.platform} ${release()} ${arch()}`,
      browser: browserVersion || 'Chromium (Playwright bundled)',
      livekitServer: livekitVersion,
      ffmpeg: ffmpegVersion,
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
      demoOutput: `${DEMO_END.width}x${DEMO_END.height}`,
      harness: 'scripts/record-demo.ts (Playwright Chromium headless)',
    },
    mediaNote:
      'Chromium synthetic camera and microphone were used (--use-fake-device-for-media-stream, --use-fake-ui-for-media-stream). The video pattern and audio tone are generated by the browser, not real hardware.',
    passed: failed.length === 0 && flowError === null,
    assertionCount: assertions.length,
    failedCount: failed.length,
    flowError,
    assertions,
    mediaStats,
    audioEvidence,
    uiEvidence,
    files: {
      demoMp4: DEMO_MP4,
      tabAVideo: TAB_A_VIDEO,
      tabBVideo: TAB_B_VIDEO,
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

let browserVersion = '';
let livekitVersion = '';
let ffmpegVersion = '';

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log('[record] cleaning artifacts');
  rmSync(ARTIFACTS, { recursive: true, force: true });
  for (const dir of [RECORDING_DIR, SIGNALING_DIR, SCREENSHOTS_DIR]) mkdirSync(dir, { recursive: true });
  writeFileSync(LIVEKIT_LOG, '');
  writeFileSync(APP_SERVER_LOG, '');

  livekitVersion = existsSync(LIVEKIT_BIN) ? runVersion(LIVEKIT_BIN, ['--version']) : 'missing (.tools/livekit-server.exe)';
  ffmpegVersion = runVersion('ffmpeg', ['-version']);
  console.log(`[record] livekit: ${livekitVersion}; ffmpeg: ${ffmpegVersion}`);

  console.log('[record] building app (pnpm build)');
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

    console.log('[record] starting LiveKit server (--dev --bind 127.0.0.1)');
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

    console.log('[record] starting Looma server on 127.0.0.1:3001');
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
    });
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
    console.error(`[record] scenario failed: ${flowError}`);
  } finally {
    if (browser) browserVersion = `Chromium ${browser.version()}`;
    await finalizeBrowser();
    await stopServers();
  }

  console.log('[record] checking signaling logs');
  try {
    evaluateSignaling();
  } catch (error) {
    check('signaling.assertions', false, null, errorText(error));
  }

  console.log('[record] assembling side-by-side MP4');
  try {
    combineVideos();
  } catch (error) {
    check('recording.assembly', false, null, errorText(error));
  }

  writeSummary();
  const failed = assertions.filter((assertion) => !assertion.pass);
  const summaryPath = RUN_SUMMARY;
  console.log(`[record] summary → ${summaryPath}`);
  console.log(`[record] ${assertions.length - failed.length}/${assertions.length} assertions passed`);
  if (failed.length > 0) {
    console.error('[record] FAILED assertions:');
    for (const assertion of failed) console.error(`  - ${assertion.name}${assertion.detail ? `: ${assertion.detail}` : ''}`);
  }
  process.exitCode = failed.length > 0 || flowError !== null ? 1 : 0;
}

main().catch((error) => {
  console.error(`[record] fatal: ${errorText(error)}`);
  process.exitCode = 1;
});
