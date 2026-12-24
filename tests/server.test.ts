import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { EventLog } from '../src/server/event-log';
import type { LoomaConfig } from '../src/server/livekit-token';
import type { SignalEvent } from '../src/shared/protocol';

const SECRET = 'test-secret-do-not-log-me-0123456789';

let tempDir: string;
let server: Server | undefined;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'looma-test-'));
});

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  }
  await rm(tempDir, { recursive: true, force: true });
});

async function startApp(options: { distDir?: string } = {}) {
  const logPath = join(tempDir, 'events.jsonl');
  const config: LoomaConfig = {
    port: 0,
    host: '127.0.0.1',
    livekitUrl: 'ws://127.0.0.1:7880',
    livekitApiKey: 'devkey',
    livekitApiSecret: SECRET,
    eventLogPath: logPath,
    maxParticipants: 2,
  };
  const events = new EventLog(logPath);
  const app = createApp({ config, events, distDir: options.distDir ?? join(tempDir, 'missing-dist') });
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server?.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  async function readEvents(): Promise<SignalEvent[]> {
    const raw = await readFile(logPath, 'utf8').catch(() => '');
    return raw
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as SignalEvent);
  }
  return { base, logPath, readEvents };
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split('.');
  expect(parts).toHaveLength(3);
  return JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('Looma server API', () => {
  it('reports health without leaking secrets', async () => {
    const { base } = await startApp();
    const response = await fetch(`${base}/api/health`);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, service: 'looma', livekitUrl: 'ws://127.0.0.1:7880' });
    expect(text).not.toContain(SECRET);
  });

  it('issues a scoped grant with an opaque identity and logs without the JWT', async () => {
    const { base, readEvents } = await startApp();
    const response = await fetch(`${base}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: 'looma-demo', name: '  Maya  ' }),
    });
    expect(response.status).toBe(200);
    const grant = (await response.json()) as {
      url: string;
      token: string;
      room: string;
      identity: string;
      name: string;
    };
    expect(grant.url).toBe('ws://127.0.0.1:7880');
    expect(grant.room).toBe('looma-demo');
    expect(grant.name).toBe('Maya');
    expect(grant.identity).toMatch(/^p_[0-9a-f]{16}$/);

    const claims = decodeJwtPayload(grant.token);
    expect(claims.sub).toBe(grant.identity);
    expect(claims.name).toBe('Maya');
    expect(claims.exp as number).toBeGreaterThan(claims.nbf as number);
    expect((claims.exp as number) - (claims.nbf as number)).toBe(7200);
    expect(claims.video).toMatchObject({
      room: 'looma-demo',
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    expect(claims.roomConfig).toMatchObject({ maxParticipants: 2 });

    const events = await readEvents();
    expect(events.map((event) => event.type)).toEqual(['token.requested', 'token.issued']);
    expect(events[0]).toMatchObject({ actor: 'server', room: 'looma-demo', detail: { name: 'Maya' } });
    expect(events[1]).toMatchObject({
      actor: grant.identity,
      room: 'looma-demo',
      detail: { name: 'Maya', identity: grant.identity, ttlSeconds: 7200 },
    });
    for (const event of events) expect(typeof event.ts).toBe('string');

    // Raw log file must never contain the signed token or the signing secret.
    const raw = await readFile(join(tempDir, 'events.jsonl'), 'utf8');
    expect(raw).not.toContain(grant.token);
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain(grant.token.split('.')[2] ?? 'never');
  });

  it('gives two participants distinct identities in the same room', async () => {
    const { base } = await startApp();
    const join = async (name: string) =>
      (await (
        await fetch(`${base}/api/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ room: 'looma-demo', name }),
        })
      ).json()) as { identity: string };
    const a = await join('Maya');
    const b = await join('Jonah');
    expect(a.identity).not.toBe(b.identity);
  });

  it('rejects invalid join input and logs the rejection without secrets', async () => {
    const { base, readEvents } = await startApp();
    const badRoom = await fetch(`${base}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: 'Not A Room', name: 'Maya' }),
    });
    expect(badRoom.status).toBe(400);
    expect(await badRoom.json()).toMatchObject({ field: 'room' });

    const badName = await fetch(`${base}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: 'looma-demo', name: '   ' }),
    });
    expect(badName.status).toBe(400);
    expect(await badName.json()).toMatchObject({ field: 'name' });

    const malformed = await fetch(`${base}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(malformed.status).toBe(400);

    const events = await readEvents();
    expect(events.filter((event) => event.type === 'token.rejected')).toHaveLength(3);
    expect(events.filter((event) => event.type === 'token.issued')).toHaveLength(0);
    expect(JSON.stringify(events)).not.toContain(SECRET);
  });

  it('accepts browser events in order and rejects unknown event types', async () => {
    const { base, readEvents } = await startApp();
    const post = (body: unknown) =>
      fetch(`${base}/api/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    const first = await post({
      actor: 'p_0123456789abcdef',
      room: 'looma-demo',
      type: 'connection.state_changed',
      detail: { state: 'connected', name: 'Maya' },
    });
    expect(first.status).toBe(204);
    const second = await post({
      actor: 'p_fedcba9876543210',
      room: 'looma-demo',
      type: 'track.muted',
      detail: { name: 'Jonah', source: 'microphone' },
    });
    expect(second.status).toBe(204);

    const unknown = await post({ actor: 'p_1', room: 'looma-demo', type: 'evil.event' });
    expect(unknown.status).toBe(400);

    const events = await readEvents();
    expect(events.map((event) => event.type)).toEqual([
      'connection.state_changed',
      'track.muted',
      'event.rejected',
    ]);
    expect(events[1]).toMatchObject({ actor: 'p_fedcba9876543210', detail: { name: 'Jonah' } });
  });

  it('returns a JSON 404 for unknown API routes', async () => {
    const { base } = await startApp();
    const response = await fetch(`${base}/api/nope`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'Not found.' });
  });

  it('serves the built client with SPA fallback and immutable assets, even from a dot-directory path', async () => {
    // A dot-directory in the project path (e.g. ~/.t3/...) must not be mistaken
    // for a hidden file when sending index.html.
    const distDir = join(tempDir, '.project', 'dist');
    await mkdir(join(distDir, 'assets'), { recursive: true });
    await writeFile(join(distDir, 'index.html'), '<!doctype html><div id="root"></div>');
    await writeFile(join(distDir, 'assets', 'app.js'), 'console.log("looma");');
    await writeFile(join(distDir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const { base } = await startApp({ distDir });

    const root = await fetch(`${base}/`);
    expect(root.status).toBe(200);
    expect(root.headers.get('cache-control')).toBe('no-cache');
    expect(await root.text()).toContain('id="root"');

    const deepLink = await fetch(`${base}/?room=looma-demo`);
    expect(deepLink.status).toBe(200);
    expect(await deepLink.text()).toContain('id="root"');

    const asset = await fetch(`${base}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect(await asset.text()).toContain('looma');

    const icon = await fetch(`${base}/icon.svg`);
    expect(icon.status).toBe(200);
    expect(await icon.text()).toContain('<svg');

    const api = await fetch(`${base}/api/nope`);
    expect(api.status).toBe(404);
    expect(await api.json()).toMatchObject({ error: 'Not found.' });
  });

  it('explains how to build when the client dist folder is missing', async () => {
    const { base } = await startApp();
    const response = await fetch(`${base}/`);
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('pnpm build');
  });
});
