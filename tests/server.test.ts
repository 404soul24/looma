import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as apiNotFound } from '../src/app/api/[...path]/route';
import { POST as postEvents } from '../src/app/api/events/route';
import { GET as getHealth } from '../src/app/api/health/route';
import { POST as postToken } from '../src/app/api/token/route';
import type { SignalEvent } from '../src/shared/protocol';

const SECRET = 'test-secret-do-not-log-me-0123456789';

let tempDir: string;
let logPath: string;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'looma-test-'));
  logPath = join(tempDir, 'events.jsonl');
  const env: Record<string, string> = {
    LIVEKIT_URL: 'ws://127.0.0.1:7880',
    LIVEKIT_API_KEY: 'devkey',
    LIVEKIT_API_SECRET: SECRET,
    LOOMA_EVENT_LOG: logPath,
  };
  for (const [key, value] of Object.entries(env)) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  }
});

afterEach(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(tempDir, { recursive: true, force: true });
});

async function readEvents(): Promise<SignalEvent[]> {
  const raw = await readFile(logPath, 'utf8').catch(() => '');
  return raw
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as SignalEvent);
}

function jsonRequest(path: string, body: unknown): Request {
  return new Request(`http://127.0.0.1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split('.');
  expect(parts).toHaveLength(3);
  return JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('Looma API route handlers', () => {
  it('reports health without leaking secrets', async () => {
    const response = getHealth();
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, service: 'looma', livekitUrl: 'ws://127.0.0.1:7880' });
    expect(text).not.toContain(SECRET);
  });

  it('issues a scoped grant with an opaque identity and logs without the JWT', async () => {
    const response = await postToken(jsonRequest('/api/token', { room: 'looma-demo', name: '  Maya  ' }));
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
    const raw = await readFile(logPath, 'utf8');
    expect(raw).not.toContain(grant.token);
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain(grant.token.split('.')[2] ?? 'never');
  });

  it('gives two participants distinct identities in the same room', async () => {
    const join = async (name: string) =>
      (await (await postToken(jsonRequest('/api/token', { room: 'looma-demo', name }))).json()) as {
        identity: string;
      };
    const a = await join('Maya');
    const b = await join('Jonah');
    expect(a.identity).not.toBe(b.identity);
  });

  it('rejects invalid join input and logs the rejection without secrets', async () => {
    const badRoom = await postToken(jsonRequest('/api/token', { room: 'Not A Room', name: 'Maya' }));
    expect(badRoom.status).toBe(400);
    expect(await badRoom.json()).toMatchObject({ field: 'room' });

    const badName = await postToken(jsonRequest('/api/token', { room: 'looma-demo', name: '   ' }));
    expect(badName.status).toBe(400);
    expect(await badName.json()).toMatchObject({ field: 'name' });

    const malformed = await postToken(jsonRequest('/api/token', '{not json'));
    expect(malformed.status).toBe(400);

    const events = await readEvents();
    expect(events.filter((event) => event.type === 'token.rejected')).toHaveLength(3);
    expect(events.filter((event) => event.type === 'token.issued')).toHaveLength(0);
    expect(JSON.stringify(events)).not.toContain(SECRET);
  });

  it('accepts browser events in order and rejects unknown event types', async () => {
    const post = (body: unknown) => postEvents(jsonRequest('/api/events', body));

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
    const response = apiNotFound();
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'Not found.' });
  });

  it('rejects malformed event payloads and logs the rejection', async () => {
    const response = await postEvents(jsonRequest('/api/events', '{nope'));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'Request body must be valid JSON.' });

    const events = await readEvents();
    expect(events.map((event) => event.type)).toEqual(['event.rejected']);
    expect(events[0]?.detail).toMatchObject({ reason: 'malformed_json' });
  });
});
