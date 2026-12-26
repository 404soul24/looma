/**
 * Shared wire shapes and validation for Looma.
 *
 * Kept dependency-free so the server, the browser client, tests and the
 * recording harness all agree on one definition.
 */

export const ROOM_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const MAX_NAME_LENGTH = 32;
export const TOKEN_TTL_SECONDS = 2 * 60 * 60;

export interface JoinInput {
  room: string;
  name: string;
}

export interface JoinGrant {
  url: string;
  token: string;
  room: string;
  identity: string;
  name: string;
}

export interface SignalEvent {
  ts: string;
  actor: string;
  room: string;
  type: string;
  detail: Record<string, unknown>;
}

/** What the browser sends; the server stamps `ts` itself. */
export interface ClientEventInput {
  actor: string;
  room: string;
  type: string;
  detail?: Record<string, unknown>;
}

/** Client-originated event types accepted by POST /api/events. */
export const CLIENT_EVENT_TYPES = [
  'connection.state_changed',
  'participant.joined',
  'participant.left',
  'track.published',
  'track.unpublished',
  'track.subscribed',
  'track.unsubscribed',
  'track.muted',
  'track.unmuted',
  'media.mute_requested',
  'media.mute_applied',
  'media.mute_failed',
  'media.camera_requested',
  'media.camera_applied',
  'media.camera_failed',
  'media.screen_requested',
  'media.screen_applied',
  'media.screen_failed',
  'media.screen_cancelled',
  'media.error',
  'room.left',
] as const;

export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

const CLIENT_EVENT_TYPE_SET: ReadonlySet<string> = new Set(CLIENT_EVENT_TYPES);
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; field?: 'room' | 'name' };

export function validateJoinInput(input: unknown): ValidationResult<JoinInput> {
  if (typeof input !== 'object' || input === null) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const raw = input as Record<string, unknown>;

  if (typeof raw.room !== 'string' || !ROOM_SLUG_PATTERN.test(raw.room)) {
    return {
      ok: false,
      field: 'room',
      error: 'Room code must be 1-48 lowercase letters, numbers or hyphens, starting with a letter or number.',
    };
  }

  if (typeof raw.name !== 'string') {
    return { ok: false, field: 'name', error: 'Display name is required.' };
  }
  const name = raw.name.trim();
  if (name.length === 0) {
    return { ok: false, field: 'name', error: 'Display name is required.' };
  }
  const length = Array.from(name).length;
  if (length > MAX_NAME_LENGTH) {
    return { ok: false, field: 'name', error: `Display name must be at most ${MAX_NAME_LENGTH} characters.` };
  }
  if (CONTROL_CHARS.test(name)) {
    return { ok: false, field: 'name', error: 'Display name contains unsupported characters.' };
  }

  return { ok: true, value: { room: raw.room, name } };
}

const MAX_EVENT_DETAIL_BYTES = 2048;

export interface ValidatedClientEvent {
  actor: string;
  room: string;
  type: ClientEventType;
  detail: Record<string, unknown>;
}

export function validateClientEvent(input: unknown): ValidationResult<ValidatedClientEvent> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, error: 'Event must be a JSON object.' };
  }
  const raw = input as Record<string, unknown>;

  if (typeof raw.actor !== 'string' || raw.actor.trim().length === 0 || raw.actor.length > 80) {
    return { ok: false, error: 'actor must be a non-empty string of at most 80 characters.' };
  }
  if (typeof raw.room !== 'string' || !ROOM_SLUG_PATTERN.test(raw.room)) {
    return { ok: false, error: 'room must be a valid room code.' };
  }
  if (typeof raw.type !== 'string' || !CLIENT_EVENT_TYPE_SET.has(raw.type)) {
    return { ok: false, error: 'type is not an accepted client event type.' };
  }
  const detail = raw.detail === undefined ? {} : raw.detail;
  if (typeof detail !== 'object' || detail === null || Array.isArray(detail)) {
    return { ok: false, error: 'detail must be a JSON object.' };
  }
  let detailJson: string;
  try {
    detailJson = JSON.stringify(detail);
  } catch {
    return { ok: false, error: 'detail must be JSON-serialisable.' };
  }
  if (detailJson.length > MAX_EVENT_DETAIL_BYTES) {
    return { ok: false, error: 'detail is too large.' };
  }

  return {
    ok: true,
    value: {
      actor: raw.actor.trim(),
      room: raw.room,
      type: raw.type as ClientEventType,
      detail: JSON.parse(detailJson) as Record<string, unknown>,
    },
  };
}

/** Build initials for a camera-off tile (first letters of up to two words). */
export function initialsFor(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const firstWord = words[0] ?? name;
  const lastWord = words.length > 1 ? (words[words.length - 1] ?? '') : '';
  const first = Array.from(firstWord)[0] ?? '?';
  const second = lastWord ? (Array.from(lastWord)[0] ?? '') : '';
  return `${first}${second}`.toUpperCase();
}

export function roomInviteUrl(origin: string, room: string): string {
  const url = new URL(origin);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', room);
  return url.toString();
}
