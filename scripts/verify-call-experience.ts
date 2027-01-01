/**
 * Call-experience verification harness.
 *
 * Starts LiveKit + the built Looma app, opens three Chromium participants with
 * synthetic media (two tones at different levels + silence), and verifies the
 * lobby haircheck, device carry/switch, active-speaker rings + float, keyboard
 * shortcuts + push-to-talk, and live noise suppression (including failure
 * revert) against the real app.
 *
 * Run with: pnpm exec tsx scripts/verify-call-experience.ts
 */
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACTS = join(ROOT, 'artifacts', 'call-experience');
const LOGS_DIR = join(ARTIFACTS, 'logs');
const SCREENSHOTS_DIR = join(ARTIFACTS, 'screenshots');
const SUMMARY_PATH = join(ARTIFACTS, 'summary.json');
const APP_EVENTS = join(LOGS_DIR, 'app-events.jsonl');
const APP_SERVER_LOG = join(LOGS_DIR, 'app-server.log');
const LIVEKIT_LOG = join(LOGS_DIR, 'livekit-server.log');

const LIVEKIT_BIN = join(ROOT, '.tools', process.platform === 'win32' ? 'livekit-server.exe' : 'livekit-server');
const APP_PORT = 3001;
const LIVEKIT_PORT = 7880;
const LIVEKIT_URL = `ws://127.0.0.1:${LIVEKIT_PORT}`;
const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
const ROOM = `call-controls-${Date.now().toString(36)}`;
const VIEWPORT = { width: 1440, height: 900 } as const;

const sleep = (ms: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, ms));

interface Assertion {
  name: string;
  pass: boolean;
  measured: unknown;
}

const assertions: Assertion[] = [];
const screenshots: string[] = [];
const evidence: Record<string, unknown> = {};
let flowError: string | null = null;

function check(name: string, pass: boolean, measured: unknown = null): boolean {
  assertions.push({ name, pass: Boolean(pass), measured });
  const shown = measured === null || measured === undefined ? '' : ` ${JSON.stringify(measured).slice(0, 260)}`;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${shown}`);
  return Boolean(pass);
}

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs: number,
  label: string,
  intervalMs = 120,
): Promise<T> {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = errorText(error);
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${lastError ? ` (${lastError})` : ''}`);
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

function readEvents(): Array<Record<string, unknown>> {
  if (!existsSync(APP_EVENTS)) return [];
  return readFileSync(APP_EVENTS, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
}

function countEvents(type: string, detailMatch?: Record<string, unknown>): number {
  return readEvents().filter((event) => {
    if (event.type !== type) return false;
    if (!detailMatch) return true;
    const detail = (event.detail ?? {}) as Record<string, unknown>;
    return Object.entries(detailMatch).every(([key, value]) => detail[key] === value);
  }).length;
}

function writeToneWav(path: string, frequency: number, amplitude: number, seconds = 60): void {
  const sampleRate = 48_000;
  const samples = Math.floor(sampleRate * seconds);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) {
    const sample = amplitude * Math.sin((2 * Math.PI * frequency * index) / sampleRate);
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + index * 2);
  }
  writeFileSync(path, buffer);
}

// ---------------------------------------------------------------------------
// Process handling
// ---------------------------------------------------------------------------

let livekitProc: ChildProcess | undefined;
let appProc: ChildProcess | undefined;

function spawnToLog(command: string, args: string[], logPath: string, options: SpawnOptions): ChildProcess {
  const fd = openSync(logPath, 'a');
  const child = spawn(command, args, { ...options, stdio: ['ignore', fd, fd] });
  child.once('exit', () => {
    try {
      closeSync(fd);
    } catch {
      // Already closed.
    }
  });
  return child;
}

async function stopProcess(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<boolean>((resolveExit) => child.once('exit', () => resolveExit(true)));
  child.kill();
  const didExit = await Promise.race([exited, sleep(4000).then(() => false)]);
  if (didExit) return;
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGKILL');
  }
  await Promise.race([exited, sleep(1500)]);
}

// ---------------------------------------------------------------------------
// Browser helpers
// ---------------------------------------------------------------------------

interface Participant {
  name: string;
  frequency: number;
  amplitude: number;
  wavPath: string;
  browser?: Browser;
  context?: BrowserContext;
  page?: Page;
}

const participants: Record<'maya' | 'jonah' | 'sam', Participant> = {
  maya: { name: 'Maya', frequency: 440, amplitude: 0.32, wavPath: join(LOGS_DIR, 'maya-tone.wav') },
  jonah: { name: 'Jonah', frequency: 330, amplitude: 0.22, wavPath: join(LOGS_DIR, 'jonah-tone.wav') },
  sam: { name: 'Sam', frequency: 0, amplitude: 0, wavPath: join(LOGS_DIR, 'sam-silence.wav') },
};

const INIT_SCRIPT = `
(() => {
  globalThis.__name = globalThis.__name || ((value) => value);
  const media = navigator.mediaDevices;
  if (!media) return;
  const info = { gum: [], applyCalls: [], sinkCalls: [] };
  globalThis.__loomaTest = info;
  const originalGum = media.getUserMedia.bind(media);
  media.getUserMedia = async (constraints) => {
    const stream = await originalGum(constraints);
    const record = { constraints, tracks: [] };
    for (const track of stream.getTracks()) {
      record.tracks.push({
        kind: track.kind,
        id: track.id,
        track,
        listener: track.addEventListener('ended', () => { record.ended = true; }),
      });
    }
    info.gum.push(record);
    return stream;
  };
  const proto = MediaStreamTrack.prototype;
  const originalApply = proto.applyConstraints;
  proto.applyConstraints = function (constraints) {
    info.applyCalls.push({ constraints, at: Date.now() });
    return originalApply.call(this, constraints);
  };
  if (typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype.setSinkId === 'function') {
    const originalSink = HTMLMediaElement.prototype.setSinkId;
    HTMLMediaElement.prototype.setSinkId = function (id) {
      info.sinkCalls.push(id);
      return originalSink.call(this, id);
    };
  }
})();
`;

async function launchParticipant(participant: Participant): Promise<Page> {
  const args = [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    `--use-file-for-fake-audio-capture=${participant.wavPath}`,
  ];
  let browser: Browser;
  try {
    browser = await chromium.launch({ headless: true, args });
  } catch {
    browser = await chromium.launch({ headless: true, channel: 'chrome', args });
  }
  participant.browser = browser;
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, permissions: ['camera', 'microphone'] });
  participant.context = context;
  await context.addInitScript(INIT_SCRIPT);
  const page = await context.newPage();
  participant.page = page;
  page.on('pageerror', (error) => console.warn(`[verify] ${participant.name} pageerror: ${error.message}`));
  return page;
}

async function tileSnapshot(page: Page, name: string) {
  return page.evaluate((targetName) => {
    const tiles = Array.from(
      document.querySelectorAll('[data-testid$="-tile"]'),
    ).filter((element) => element.getAttribute('data-name') === targetName);
    return tiles.map((element) => {
      const ring = element.querySelector('[data-testid$="-speaking-ring"]');
      const ringStyle = ring ? getComputedStyle(ring) : null;
      return {
        testId: element.getAttribute('data-testid'),
        identity: element.getAttribute('data-identity'),
        speaking: element.getAttribute('data-speaking') === 'true',
        cameraOff: element.getAttribute('data-camera-off') === 'true',
        muted: element.getAttribute('data-muted') === 'true',
        hasRing: Boolean(ring),
        ringBorder: ringStyle ? ringStyle.borderTopWidth : null,
        ringColor: ringStyle ? ringStyle.borderTopColor : null,
      };
    });
  }, name);
}

async function waitTileSpeaking(page: Page, name: string, speaking: boolean, timeoutMs = 20_000) {
  return waitFor(
    async () => {
      const snapshot = await tileSnapshot(page, name);
      if (snapshot.length === 0) return false;
      const match = snapshot.some((tile) => tile.speaking === speaking && tile.hasRing === speaking);
      return match ? snapshot : false;
    },
    timeoutMs,
    `${name} speaking=${speaking}`,
  );
}

async function buttonState(page: Page, testId: string) {
  return page.evaluate((id) => {
    const element = document.querySelector(`[data-testid="${id}"]`);
    if (!element) return null;
    return {
      state: element.getAttribute('data-state'),
      ptt: element.getAttribute('data-ptt'),
      disabled: (element as HTMLButtonElement).disabled,
    };
  }, testId);
}

async function waitButtonState(page: Page, testId: string, state: string, timeoutMs = 12_000) {
  return waitFor(async () => {
    const value = await buttonState(page, testId);
    return value && value.state === state ? value : false;
  }, timeoutMs, `${testId} data-state=${state}`);
}

async function openSettings(page: Page) {
  if (!(await page.locator('[data-testid="settings-panel"]').count())) {
    await page.getByTestId('settings-button').click();
  }
  await page.locator('[data-testid="settings-panel"]').waitFor();
}

async function closeSettings(page: Page) {
  if (await page.locator('[data-testid="settings-panel"]').count()) {
    await page.getByTestId('settings-close-button').click();
  }
}

async function blurActive(page: Page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
}

async function selectOptions(page: Page, testId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const select = document.querySelector(`select[data-testid="${id}"]`) as HTMLSelectElement | null;
    if (!select) return [];
    return Array.from(select.options).map((option) => option.value).filter((value) => value.length > 0);
  }, testId);
}

async function selectedValue(page: Page, testId: string): Promise<string> {
  return page.locator(`select[data-testid="${testId}"]`).inputValue();
}

async function gridOrder(page: Page) {
  return page.evaluate(() => {
    const stage = document.querySelector('section[aria-label="Video stage"]');
    const grid = stage?.querySelector('[data-floated-identity]');
    return {
      floated: grid?.getAttribute('data-floated-identity') ?? null,
      tiles: Array.from(grid?.querySelectorAll('article[data-testid$="-tile"]') ?? []).map((tile) => ({
        name: tile.getAttribute('data-name'),
        identity: tile.getAttribute('data-identity'),
        className: tile.getAttribute('class'),
      })),
    };
  });
}

// ---------------------------------------------------------------------------
// Main scenario
// ---------------------------------------------------------------------------

async function runScenario() {
  mkdirSync(LOGS_DIR, { recursive: true });
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  writeFileSync(APP_EVENTS, '');

  writeToneWav(participants.maya.wavPath, participants.maya.frequency, participants.maya.amplitude);
  writeToneWav(participants.jonah.wavPath, participants.jonah.frequency, participants.jonah.amplitude);
  writeToneWav(participants.sam.wavPath, 0, 0);

  for (const [label, port] of [
    ['LiveKit', LIVEKIT_PORT],
    ['app server', APP_PORT],
  ] as const) {
    if (await canConnect('127.0.0.1', port, 300)) {
      throw new Error(`Port ${port} (${label}) is already in use.`);
    }
  }

  console.log(`[verify] starting LiveKit on 127.0.0.1:${LIVEKIT_PORT}`);
  livekitProc = spawnToLog(LIVEKIT_BIN, ['--dev', '--bind', '127.0.0.1'], LIVEKIT_LOG, {
    cwd: ROOT,
    env: { ...process.env },
    windowsHide: true,
  });
  await waitFor(() => canConnect('127.0.0.1', LIVEKIT_PORT, 400), 20_000, 'LiveKit port', 250);

  console.log(`[verify] starting Looma on 127.0.0.1:${APP_PORT}`);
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
      try {
        const response = await fetch(`${BASE_URL}/api/health`);
        return response.ok;
      } catch {
        return false;
      }
    },
    20_000,
    'Looma health',
    250,
  );

  const pages: Record<string, Page> = {};
  for (const key of ['maya', 'jonah', 'sam'] as const) {
    const participant = participants[key];
    const page = await launchParticipant(participant);
    pages[key] = page;
    const url = `${BASE_URL}/?room=${ROOM}&name=${encodeURIComponent(participant.name)}`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
  }

  // --- Lobby haircheck -----------------------------------------------------
  for (const key of ['maya', 'jonah', 'sam'] as const) {
    const page = pages[key]!;
    await page.locator('[data-testid="lobby-mic-meter"][data-mic-ready="true"]').waitFor({ timeout: 20_000 });
    await page.locator('[data-testid="lobby-camera-state"][data-state="ready"]').waitFor({ timeout: 20_000 });
  }

  const mayaPage = pages.maya!;
  const jonahPage = pages.jonah!;
  const samPage = pages.sam!;

  // Device dropdowns populated.
  const lobbyDevices = {
    mic: await selectOptions(mayaPage, 'lobby-mic-select'),
    camera: await selectOptions(mayaPage, 'lobby-camera-select'),
    speaker: await selectOptions(mayaPage, 'lobby-speaker-select'),
  };
  evidence.lobbyDevices = lobbyDevices;
  check(
    'lobby.device-dropdowns-populated',
    lobbyDevices.mic.length > 0 && lobbyDevices.camera.length > 0 && lobbyDevices.speaker.length > 0,
    { counts: { mic: lobbyDevices.mic.length, camera: lobbyDevices.camera.length, speaker: lobbyDevices.speaker.length } },
  );

  // Pre-join mic level moves for the tone participant.
  const micLevels = await waitFor(
    async () => {
      const level = Number(await mayaPage.getByTestId('lobby-mic-meter').getAttribute('data-level'));
      return level > 0.08 ? { level } : false;
    },
    12_000,
    'lobby mic level > 0.08',
  );
  await sleep(1500);
  const lobbyLevels = {
    maya: await mayaPage.getByTestId('lobby-mic-meter').getAttribute('data-level'),
    jonah: await jonahPage.getByTestId('lobby-mic-meter').getAttribute('data-level'),
    sam: await samPage.getByTestId('lobby-mic-meter').getAttribute('data-level'),
  };
  evidence.lobbyLevels = lobbyLevels;
  console.log('[verify] initial lobby mic levels', JSON.stringify(lobbyLevels));
  const micStatusText = await mayaPage.getByTestId('lobby-mic-status').innerText();
  const meterBarsActive = await mayaPage.locator('[data-testid="lobby-mic-meter"] [data-bar][data-active="true"]').count();
  check('lobby.pre-join-mic-level-moves', micLevels.level > 0.08 && meterBarsActive > 0, {
    level: micLevels.level,
    micStatusText,
    meterBarsActive,
  });
  evidence.micLevels = { level: micLevels.level, meterBarsActive, micStatusText };

  const previewLive = await mayaPage.getByTestId('lobby-preview-video').getAttribute('data-live');
  check('lobby.camera-preview-live', previewLive === 'true', { previewLive });

  // Maya picks a non-default camera + speaker; Sam picks non-default mic/camera/speaker
  // (Sam is silent anyway, so changing the mic cannot disturb the tone tests).
  const mayaCameraPick = lobbyDevices.camera.length > 1 ? lobbyDevices.camera[lobbyDevices.camera.length - 1]! : lobbyDevices.camera[0]!;
  const mayaLobbyMic = await selectedValue(mayaPage, 'lobby-mic-select');
  await mayaPage.selectOption('[data-testid="lobby-camera-select"]', mayaCameraPick);
  const mayaSpeakerPick = lobbyDevices.speaker.length > 1 ? lobbyDevices.speaker[lobbyDevices.speaker.length - 1]! : lobbyDevices.speaker[0]!;
  await mayaPage.selectOption('[data-testid="lobby-speaker-select"]', mayaSpeakerPick);
  await mayaPage.locator('[data-testid="lobby-camera-state"][data-state="ready"]').waitFor({ timeout: 15_000 });

  const samDevices = {
    mic: await selectOptions(samPage, 'lobby-mic-select'),
    camera: await selectOptions(samPage, 'lobby-camera-select'),
    speaker: await selectOptions(samPage, 'lobby-speaker-select'),
  };
  const samPick = {
    mic: samDevices.mic.length > 1 ? samDevices.mic[samDevices.mic.length - 1]! : samDevices.mic[0]!,
    camera: samDevices.camera.length > 1 ? samDevices.camera[samDevices.camera.length - 1]! : samDevices.camera[0]!,
    speaker: samDevices.speaker.length > 1 ? samDevices.speaker[samDevices.speaker.length - 1]! : samDevices.speaker[0]!,
  };
  await samPage.selectOption('[data-testid="lobby-mic-select"]', samPick.mic);
  await samPage.locator('[data-testid="lobby-mic-meter"][data-mic-ready="true"]').waitFor({ timeout: 15_000 });
  await samPage.selectOption('[data-testid="lobby-camera-select"]', samPick.camera);
  await samPage.locator('[data-testid="lobby-camera-state"][data-state="ready"]').waitFor({ timeout: 15_000 });
  await samPage.selectOption('[data-testid="lobby-speaker-select"]', samPick.speaker);

  // Confirm selections shown before joining.
  const lobbySelections = {
    maya: {
      mic: await selectedValue(mayaPage, 'lobby-mic-select'),
      camera: await selectedValue(mayaPage, 'lobby-camera-select'),
      speaker: await selectedValue(mayaPage, 'lobby-speaker-select'),
    },
    sam: {
      mic: await selectedValue(samPage, 'lobby-mic-select'),
      camera: await selectedValue(samPage, 'lobby-camera-select'),
      speaker: await selectedValue(samPage, 'lobby-speaker-select'),
    },
  };
  evidence.lobbySelections = lobbySelections;
  check(
    'lobby.device-selection-updates',
    lobbySelections.maya.camera === mayaCameraPick &&
      lobbySelections.maya.speaker === mayaSpeakerPick &&
      lobbySelections.sam.mic === samPick.mic &&
      lobbySelections.sam.camera === samPick.camera &&
      lobbySelections.sam.speaker === samPick.speaker,
    { mayaCameraPick, mayaSpeakerPick, samPick },
  );

  // Snapshot lobby getUserMedia tracks before joining.
  const lobbyTrackSnapshot = async (page: Page) =>
    page.evaluate(() => {
      const test = (window as unknown as { __loomaTest: { gum: Array<{ tracks: Array<{ kind: string; track: MediaStreamTrack }> }> } }).__loomaTest;
      const tracks = test.gum.flatMap((entry) => entry.tracks);
      return {
        calls: test.gum.length,
        total: tracks.length,
        active: tracks.filter((entry) => entry.track.readyState === 'live').length,
        kinds: tracks.map((entry) => entry.kind),
        states: tracks.map((entry) => entry.track.readyState),
      };
    });
  const lobbyBeforeJoin = {
    maya: await lobbyTrackSnapshot(mayaPage),
    jonah: await lobbyTrackSnapshot(jonahPage),
    sam: await lobbyTrackSnapshot(samPage),
  };
  evidence.lobbyBeforeJoin = lobbyBeforeJoin;

  await mayaPage.screenshot({ path: join(SCREENSHOTS_DIR, 'lobby-haircheck.png') });
  screenshots.push('lobby-haircheck.png');

  // Join all three.
  for (const key of ['maya', 'jonah', 'sam'] as const) {
    await pages[key]!.getByTestId('lobby-join').click();
    await pages[key]!.locator('[data-testid="connection-state"][data-state="connected"]').waitFor({ timeout: 25_000 });
  }
  for (const key of ['maya', 'jonah', 'sam'] as const) {
    const page = pages[key]!;
    await page.locator('[data-testid="participant-count"]', { hasText: '3 in room' }).waitFor({ timeout: 25_000 });
    await waitFor(async () => {
      const state = await buttonState(page, 'mute-button');
      return state && !state.disabled && state.state !== 'starting' ? state : false;
    }, 25_000, `${key} media ready`);
  }

  // Lobby preview tracks released after join.
  await sleep(500);
  const lobbyAfterJoin = {
    maya: await lobbyTrackSnapshot(mayaPage),
    jonah: await lobbyTrackSnapshot(jonahPage),
    sam: await lobbyTrackSnapshot(samPage),
  };
  evidence.lobbyAfterJoin = lobbyAfterJoin;
  check(
    'lobby.preview-tracks-released-on-join',
    (Object.keys(lobbyAfterJoin) as Array<keyof typeof lobbyAfterJoin>).every((key) => {
      const before = lobbyBeforeJoin[key];
      const after = lobbyAfterJoin[key];
      // The first N getUserMedia calls belong to the lobby; the call's own
      // tracks start after them and must remain live.
      const lobbyStates = after.states.slice(0, before.total);
      return (
        before.total > 0 &&
        after.calls > before.calls &&
        lobbyStates.length === before.total &&
        lobbyStates.every((state) => state === 'ended')
      );
    }),
    { before: lobbyBeforeJoin, after: lobbyAfterJoin },
  );

  // --- Carried device selections + initial speaker switch -------------------
  await sleep(800);
  const initialSpeakerApplied = countEvents('media.device_applied', {
    kind: 'audiooutput',
    deviceId: lobbySelections.maya.speaker,
  });
  check(
    'devices.lobby-speaker-carried-into-call',
    initialSpeakerApplied > 0 && lobbySelections.maya.speaker === mayaSpeakerPick,
    { initialSpeakerApplied, speaker: lobbySelections.maya.speaker },
  );
  evidence.initialSpeakerApplied = initialSpeakerApplied;

  // Sam's settings panel shows the devices chosen in the lobby.
  await openSettings(samPage);
  const samInCallSelections = {
    mic: await selectedValue(samPage, 'settings-mic-select'),
    camera: await selectedValue(samPage, 'settings-camera-select'),
    speaker: await selectedValue(samPage, 'settings-speaker-select'),
  };
  evidence.samInCallSelections = samInCallSelections;
  check(
    'devices.lobby-selection-carried-into-call-settings',
    samInCallSelections.mic === samPick.mic &&
      samInCallSelections.camera === samPick.camera &&
      samInCallSelections.speaker === samPick.speaker,
    { samPick, samInCallSelections },
  );
  await closeSettings(samPage);

  // --- Active speaker ring + float -----------------------------------------
  // Jonah mutes so Maya is the only talker; Sam is silent.
  await jonahPage.getByTestId('mute-button').click();
  await waitButtonState(jonahPage, 'mute-button', 'off');

  const mayaSpeaksOnMaya = await waitTileSpeaking(mayaPage, 'Maya', true);
  const mayaSpeaksOnSam = await waitTileSpeaking(samPage, 'Maya', true);
  const nonSpeakersOnMaya = {
    jonah: await tileSnapshot(mayaPage, 'Jonah'),
    sam: await tileSnapshot(mayaPage, 'Sam'),
  };
  check(
    'speaker.ring-on-maya-grid',
    mayaSpeaksOnMaya.some((tile) => tile.hasRing && tile.ringBorder !== '0px') &&
      mayaSpeaksOnSam.some((tile) => tile.hasRing) &&
      nonSpeakersOnMaya.jonah.every((tile) => !tile.speaking && !tile.hasRing) &&
      nonSpeakersOnMaya.sam.every((tile) => !tile.speaking && !tile.hasRing),
    {
      mayaOnMaya: mayaSpeaksOnMaya,
      mayaOnSam: mayaSpeaksOnSam,
      nonSpeakersOnMaya,
    },
  );

  // Float defaults off; opening settings shows it.
  await openSettings(mayaPage);
  const floatDefault = await mayaPage.getByTestId('float-speaker-toggle').getAttribute('data-state');
  const gridBeforeFloat = await gridOrder(mayaPage);
  check(
    'float.defaults-off-and-base-order',
    floatDefault === 'off' && gridBeforeFloat.tiles[0]?.name !== 'Maya' && gridBeforeFloat.tiles.length === 3,
    { floatDefault, order: gridBeforeFloat.tiles.map((tile) => tile.name) },
  );

  await mayaPage.getByTestId('float-speaker-toggle').click();
  const floatedMaya = await waitFor(async () => {
    const order = await gridOrder(mayaPage);
    return order.floated && order.tiles[0]?.name === 'Maya' ? order : false;
  }, 8000, 'Maya floated to featured slot');
  const floatStatusMaya = await mayaPage.getByTestId('float-speaker-status').innerText();
  const mayaIdentity = floatedMaya.tiles[0]?.identity;
  check(
    'float.moves-speaking-local-tile-to-featured-first',
    floatedMaya.floated === mayaIdentity && floatedMaya.tiles[0]?.name === 'Maya',
    { floated: floatedMaya.floated, first: floatedMaya.tiles[0]?.name, order: floatedMaya.tiles.map((tile) => tile.name), floatStatusMaya },
  );
  evidence.floatMaya = { floated: floatedMaya.floated, order: floatedMaya.tiles.map((tile) => tile.name), floatStatusMaya };
  await mayaPage.screenshot({ path: join(SCREENSHOTS_DIR, 'settings-float-speaker.png') });
  screenshots.push('settings-float-speaker.png');

  // Close settings so grid screenshots are clean, then switch talker to Jonah.
  await closeSettings(mayaPage);
  await mayaPage.getByTestId('mute-button').click();
  await waitButtonState(mayaPage, 'mute-button', 'off');

  // Jonah turns camera off before speaking, proving the ring is readable on a camera-off tile.
  await jonahPage.getByTestId('camera-button').click();
  await waitButtonState(jonahPage, 'camera-button', 'off');
  await waitFor(async () => {
    const tiles = await tileSnapshot(mayaPage, 'Jonah');
    return tiles.some((tile) => tile.cameraOff);
  }, 8000, 'Jonah camera-off visible to Maya');

  await jonahPage.getByTestId('mute-button').click();
  await waitButtonState(jonahPage, 'mute-button', 'on');

  const jonahSpeaksOnMaya = await waitTileSpeaking(mayaPage, 'Jonah', true);
  const mayaStops = await waitTileSpeaking(mayaPage, 'Maya', false, 8000);
  const floatedJonah = await waitFor(async () => {
    const order = await gridOrder(mayaPage);
    return order.tiles[0]?.name === 'Jonah' && order.floated === order.tiles[0]?.identity ? order : false;
  }, 12_000, 'Jonah floated to featured slot');
  const jonahTile = jonahSpeaksOnMaya.find((tile) => tile.cameraOff && tile.hasRing);
  check(
    'speaker.ring-follows-talker-to-camera-off-tile',
    Boolean(jonahTile) &&
      jonahSpeaksOnMaya.some((tile) => tile.speaking && tile.cameraOff && tile.hasRing) &&
      mayaStops.every((tile) => !tile.speaking && !tile.hasRing),
    { jonahSpeaksOnMaya, mayaStops, float: { floated: floatedJonah.floated, order: floatedJonah.tiles.map((tile) => tile.name) } },
  );
  check(
    'float.reorders-grid-to-new-speaker',
    floatedJonah.tiles[0]?.name === 'Jonah' && floatedJonah.tiles[0]?.identity === floatedJonah.floated,
    { order: floatedJonah.tiles.map((tile) => tile.name), floated: floatedJonah.floated },
  );
  evidence.floatJonah = { order: floatedJonah.tiles.map((tile) => tile.name), floated: floatedJonah.floated };
  await mayaPage.screenshot({ path: join(SCREENSHOTS_DIR, 'grid-speaking-float.png') });
  screenshots.push('grid-speaking-float.png');

  // --- Keyboard shortcuts + PTT (on Sam's page) -----------------------------
  await blurActive(samPage);
  const samInitial = {
    mic: await buttonState(samPage, 'mute-button'),
    camera: await buttonState(samPage, 'camera-button'),
    hand: await buttonState(samPage, 'hand-button'),
  };
  await samPage.keyboard.press('m');
  await waitButtonState(samPage, 'mute-button', 'off');
  await samPage.keyboard.press('m');
  await waitButtonState(samPage, 'mute-button', 'on');
  await samPage.keyboard.press('v');
  await waitButtonState(samPage, 'camera-button', 'off');
  const samCameraOffTile = await waitFor(async () => {
    const tiles = await tileSnapshot(samPage, 'Sam');
    return tiles.some((tile) => tile.cameraOff) ? tiles : false;
  }, 5000, 'Sam camera off via V');
  await samPage.keyboard.press('v');
  await waitButtonState(samPage, 'camera-button', 'on');
  await samPage.keyboard.press('h');
  await waitButtonState(samPage, 'hand-button', 'raised');
  const samHandTile = await waitFor(async () => {
    const raised = await samPage.evaluate(() => {
      const tile = document.querySelector('[data-testid$="-tile"][data-name="Sam"]');
      return tile?.getAttribute('data-hand-raised');
    });
    return raised === 'true' ? raised : false;
  }, 5000, 'Sam hand raised tile');
  await samPage.keyboard.press('h');
  await waitButtonState(samPage, 'hand-button', 'idle');
  check(
    'shortcuts.m-v-h-work',
    samInitial.mic?.state === 'on' &&
      samInitial.camera?.state === 'on' &&
      samCameraOffTile.some((tile) => tile.cameraOff) &&
      samHandTile === 'true',
    { samInitial, samCameraOffTile, samHandTile },
  );

  // Typing guard: keys and Space in the chat input must not trigger call controls.
  await samPage.getByTestId('chat-toggle-button').click();
  const chatInput = samPage.getByTestId('chat-input');
  await chatInput.waitFor();
  await chatInput.click();
  const beforeTyping = {
    mic: await buttonState(samPage, 'mute-button'),
    camera: await buttonState(samPage, 'camera-button'),
    hand: await buttonState(samPage, 'hand-button'),
  };
  await samPage.keyboard.type('mvh test ');
  await sleep(500);
  const typedValue = await chatInput.inputValue();
  const afterTyping = {
    mic: await buttonState(samPage, 'mute-button'),
    camera: await buttonState(samPage, 'camera-button'),
    hand: await buttonState(samPage, 'hand-button'),
    pttBanner: await samPage.getByTestId('push-to-talk-banner').count(),
  };
  check(
    'shortcuts.ignored-while-typing-in-chat',
    typedValue === 'mvh test ' &&
      JSON.stringify(beforeTyping) === JSON.stringify({ mic: afterTyping.mic, camera: afterTyping.camera, hand: afterTyping.hand }) &&
      afterTyping.pttBanner === 0,
    { typedValue, beforeTyping, afterTyping },
  );

  await blurActive(samPage);
  await samPage.getByTestId('copy-link-button').focus();
  const beforeButtonSpace = await buttonState(samPage, 'mute-button');
  await samPage.keyboard.press('Space');
  await sleep(500);
  const afterButtonSpace = {
    mic: await buttonState(samPage, 'mute-button'),
    pttBanner: await samPage.getByTestId('push-to-talk-banner').count(),
    activeElement: await samPage.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  };
  check(
    'shortcuts.space-not-hijacked-on-focused-button',
    afterButtonSpace.pttBanner === 0 &&
      afterButtonSpace.mic?.state === beforeButtonSpace?.state &&
      afterButtonSpace.mic?.ptt === 'idle',
    { beforeButtonSpace, afterButtonSpace },
  );

  // Close chat, then push-to-talk while muted.
  await samPage.getByTestId('chat-toggle-button').click();
  await blurActive(samPage);
  await samPage.keyboard.press('m');
  await waitButtonState(samPage, 'mute-button', 'off');
  await samPage.keyboard.down('Space');
  const pttBanner = samPage.getByTestId('push-to-talk-banner');
  await pttBanner.waitFor({ timeout: 5000 });
  await waitFor(async () => {
    const state = await buttonState(samPage, 'mute-button');
    return state?.ptt === 'active';
  }, 5000, 'PTT button active');
  const bannerText = await pttBanner.innerText();
  const pttMicState = await buttonState(samPage, 'mute-button');
  check(
    'ptt.hold-space-unmutes-and-shows-state',
    bannerText.includes('Push-to-talk live') &&
      bannerText.includes('release Space to mute') &&
      bannerText.includes('SPACE HELD') &&
      pttMicState?.ptt === 'active' &&
      pttMicState?.state === 'talking',
    { bannerText, pttMicState },
  );
  await samPage.screenshot({ path: join(SCREENSHOTS_DIR, 'dock-ptt-noise.png') });
  screenshots.push('dock-ptt-noise.png');
  await samPage.keyboard.up('Space');
  await pttBanner.waitFor({ state: 'detached', timeout: 6000 });
  await waitButtonState(samPage, 'mute-button', 'off');
  const afterRelease = await buttonState(samPage, 'mute-button');
  check('ptt.release-space-mutes-again', afterRelease?.ptt === 'idle' && afterRelease?.state === 'off', afterRelease);

  // Window blur releases PTT.
  await samPage.keyboard.down('Space');
  await pttBanner.waitFor({ timeout: 5000 });
  await samPage.evaluate(() => window.dispatchEvent(new Event('blur')));
  await pttBanner.waitFor({ state: 'detached', timeout: 6000 });
  await waitButtonState(samPage, 'mute-button', 'off');
  await samPage.keyboard.up('Space');
  check('ptt.window-blur-releases', (await buttonState(samPage, 'mute-button'))?.ptt === 'idle', {
    state: await buttonState(samPage, 'mute-button'),
  });

  // --- Noise suppression live toggle + failure revert ------------------------
  const noiseInitial = await buttonState(samPage, 'noise-toggle-button');
  await samPage.getByTestId('noise-toggle-button').click();
  await waitButtonState(samPage, 'noise-toggle-button', 'off');
  const applyCalls = await samPage.evaluate(() => {
    const test = (window as unknown as { __loomaTest: { applyCalls: Array<{ constraints: Record<string, unknown> }> } }).__loomaTest;
    return test.applyCalls.map((call) => call.constraints);
  });
  const offCall = applyCalls[applyCalls.length - 1];
  const noisePrefAfterOff = await samPage.evaluate(() => localStorage.getItem('looma.callPreferences.v1'));
  check(
    'noise.toggle-off-applies-live-track-constraints',
    noiseInitial?.state === 'on' &&
      offCall?.noiseSuppression === false &&
      offCall?.echoCancellation === true &&
      offCall?.autoGainControl === true &&
      Boolean(noisePrefAfterOff?.includes('"noiseSuppression":false')),
    { noiseInitial, offCall, noisePrefAfterOff },
  );
  evidence.noiseOff = { noiseInitial, offCall, noisePrefAfterOff };

  // Simulate the browser refusing applyConstraints on the next toggle.
  await samPage.evaluate(() => {
    const test = window as unknown as { __loomaOriginalApply?: MediaStreamTrack['applyConstraints'] };
    test.__loomaOriginalApply = MediaStreamTrack.prototype.applyConstraints;
    MediaStreamTrack.prototype.applyConstraints = function () {
      return Promise.reject(new DOMException('simulated blocker', 'NotSupportedError'));
    };
  });
  await samPage.getByTestId('noise-toggle-button').click();
  const noiseAlert = samPage.getByTestId('room-error');
  await noiseAlert.waitFor({ timeout: 6000 });
  const alertText = await noiseAlert.innerText();
  await sleep(300);
  const noiseAfterFailure = await buttonState(samPage, 'noise-toggle-button');
  const noisePrefAfterFailure = await samPage.evaluate(() => localStorage.getItem('looma.callPreferences.v1'));
  const failedEvents = countEvents('media.noise_failed');
  check(
    'noise.failure-reverts-and-explains',
    noiseAfterFailure?.state === 'off' &&
      alertText.includes('Could not turn on noise suppression') &&
      alertText.includes('Kept it off') &&
      Boolean(noisePrefAfterFailure?.includes('"noiseSuppression":false')) &&
      failedEvents > 0,
    { alertText, noiseAfterFailure, noisePrefAfterFailure, failedEvents },
  );
  evidence.noiseFailure = { alertText, noiseAfterFailure, noisePrefAfterFailure, failedEvents };
  await samPage.screenshot({ path: join(SCREENSHOTS_DIR, 'noise-toggle-failure.png') });
  screenshots.push('noise-toggle-failure.png');
  await samPage.evaluate(() => {
    const test = window as unknown as { __loomaOriginalApply?: MediaStreamTrack['applyConstraints'] };
    if (test.__loomaOriginalApply) MediaStreamTrack.prototype.applyConstraints = test.__loomaOriginalApply;
  });

  // Preference survives mute/unmute in the same call.
  await samPage.keyboard.press('m');
  await waitButtonState(samPage, 'mute-button', 'on');
  await samPage.keyboard.press('m');
  await waitButtonState(samPage, 'mute-button', 'off');
  const noiseAfterRemute = await buttonState(samPage, 'noise-toggle-button');
  check('noise.preference-retained-across-unmute', noiseAfterRemute?.state === 'off', noiseAfterRemute);

  // --- In-call device switching succeeds (Maya) -----------------------------
  await openSettings(mayaPage);
  const micOptions = await selectOptions(mayaPage, 'settings-mic-select');
  const currentMic = await selectedValue(mayaPage, 'settings-mic-select');
  const nextMic = micOptions.find((value) => value !== currentMic);
  if (nextMic) {
    const beforeCount = countEvents('media.device_applied', { kind: 'audioinput' });
    await mayaPage.selectOption('[data-testid="settings-mic-select"]', nextMic);
    await waitFor(async () => (await selectedValue(mayaPage, 'settings-mic-select')) === nextMic, 8000, 'mic select updated');
    await waitFor(async () => (countEvents('media.device_applied', { kind: 'audioinput' }) > beforeCount ? true : false), 8000, 'audioinput applied event');
    const appliedCount = countEvents('media.device_applied', { kind: 'audioinput' });
    check('devices.in-call-mic-switch-succeeds', appliedCount > beforeCount, { currentMic, nextMic, appliedCount });
    evidence.micSwitch = { currentMic, nextMic, appliedCount };
  } else {
    check('devices.in-call-mic-switch-succeeds', false, { reason: 'only one microphone option' });
  }

  const cameraOptions = await selectOptions(mayaPage, 'settings-camera-select');
  const currentCamera = await selectedValue(mayaPage, 'settings-camera-select');
  const nextCamera = cameraOptions.find((value) => value !== currentCamera);
  if (nextCamera) {
    const beforeCount = countEvents('media.device_applied', { kind: 'videoinput' });
    await mayaPage.selectOption('[data-testid="settings-camera-select"]', nextCamera);
    await waitFor(async () => (await selectedValue(mayaPage, 'settings-camera-select')) === nextCamera, 8000, 'camera select updated');
    await waitFor(async () => (countEvents('media.device_applied', { kind: 'videoinput' }) > beforeCount ? true : false), 8000, 'videoinput applied event');
    const appliedCount = countEvents('media.device_applied', { kind: 'videoinput' });
    check('devices.in-call-camera-switch-succeeds', appliedCount > beforeCount, { currentCamera, nextCamera, appliedCount });
    evidence.cameraSwitch = { currentCamera, nextCamera, appliedCount };
  } else {
    // Chromium's fake device exposes exactly one camera, so there is no second
    // camera to switch to; the dropdown must still be populated and enabled.
    const cameraSelectEnabled = await mayaPage.locator('select[data-testid="settings-camera-select"]').isEnabled();
    check('devices.in-call-camera-select-available', cameraOptions.length === 1 && cameraSelectEnabled, {
      cameraOptions: cameraOptions.length,
      cameraSelectEnabled,
      note: 'Chromium fake device exposes one camera; mic + speaker switching exercised the live switch path.',
    });
    evidence.cameraSwitch = { cameraOptions: cameraOptions.length, cameraSelectEnabled, note: 'single fake camera; not switchable' };
  }

  const speakerOptions = await selectOptions(mayaPage, 'settings-speaker-select');
  const currentSpeaker = await selectedValue(mayaPage, 'settings-speaker-select');
  const nextSpeaker = speakerOptions.find((value) => value !== currentSpeaker);
  if (nextSpeaker) {
    const beforeCount = countEvents('media.device_applied', { kind: 'audiooutput' });
    await mayaPage.selectOption('[data-testid="settings-speaker-select"]', nextSpeaker);
    await waitFor(async () => (await selectedValue(mayaPage, 'settings-speaker-select')) === nextSpeaker, 8000, 'speaker select updated');
    await waitFor(async () => (countEvents('media.device_applied', { kind: 'audiooutput' }) > beforeCount ? true : false), 8000, 'audiooutput applied event');
    const appliedCount = countEvents('media.device_applied', { kind: 'audiooutput' });
    check('devices.in-call-speaker-switch-succeeds', appliedCount > beforeCount, { currentSpeaker, nextSpeaker, appliedCount });
    evidence.speakerSwitch = { currentSpeaker, nextSpeaker, appliedCount };
  } else {
    check('devices.in-call-speaker-switch-succeeds', false, { reason: 'only one speaker option' });
  }
  await mayaPage.screenshot({ path: join(SCREENSHOTS_DIR, 'settings-devices-in-call.png') });
  screenshots.push('settings-devices-in-call.png');
  await closeSettings(mayaPage);

  const errorsAfterDevices = await mayaPage.getByTestId('room-error').count();
  check('devices.in-call-switches-no-error-alert', errorsAfterDevices === 0, { errorsAfterDevices });

  // Event log + no unexpected failures.
  const eventSummary = {
    device_applied: countEvents('media.device_applied'),
    device_requested: countEvents('media.device_requested'),
    device_failed: countEvents('media.device_failed'),
    noise_applied: countEvents('media.noise_applied'),
    noise_failed: countEvents('media.noise_failed'),
  };
  evidence.eventSummary = eventSummary;
  check(
    'signaling.device-and-noise-events-logged',
    eventSummary.device_applied >= 3 &&
      eventSummary.noise_applied >= 1 &&
      eventSummary.noise_failed >= 1 &&
      eventSummary.device_failed === 0,
    eventSummary,
  );
}

// ---------------------------------------------------------------------------

async function main() {
  try {
    await runScenario();
  } catch (error) {
    flowError = errorText(error);
    check('scenario.completed', false, { error: flowError });
    console.error(`[verify] scenario failed: ${flowError}`);
  } finally {
    for (const participant of Object.values(participants)) {
      try {
        await participant.browser?.close();
      } catch {
        // Browser already closed.
      }
    }
    await Promise.all([stopProcess(appProc), stopProcess(livekitProc)]);
  }

  const failed = assertions.filter((assertion) => !assertion.pass);
  const summary = {
    generatedAt: new Date().toISOString(),
    room: ROOM,
    baseUrl: BASE_URL,
    syntheticMedia:
      'Chromium fake camera + WAV audio files: Maya 440Hz/0.32, Jonah 330Hz/0.22, Sam silence. No real hardware.',
    passed: failed.length === 0 && flowError === null,
    assertionCount: assertions.length,
    failedCount: failed.length,
    flowError,
    screenshots,
    assertions,
    evidence,
  };
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2));
  console.log(`[verify] summary -> ${SUMMARY_PATH}`);
  console.log(`[verify] ${assertions.length - failed.length}/${assertions.length} assertions passed`);
  if (failed.length > 0) {
    for (const item of failed) console.error(`[verify] FAILED ${item.name}: ${JSON.stringify(item.measured)}`);
  }
  process.exitCode = failed.length > 0 || flowError !== null ? 1 : 0;
}

void main();
