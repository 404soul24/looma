/**
 * Shared wire shapes and validation for Looma.
 *
 * Kept dependency-free so the server, the browser client, tests and the
 * recording harness all agree on one definition.
 */

export const ROOM_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const MAX_NAME_LENGTH = 32;
export const TOKEN_TTL_SECONDS = 2 * 60 * 60;

/** Reliable LiveKit data-channel topic for ephemeral in-room social traffic. */
export const ROOM_DATA_TOPIC = 'looma.room';
export const MAX_CHAT_LENGTH = 500;
export const MAX_ROOM_MESSAGE_BYTES = 8192;
export const MAX_HAND_STATE_ENTRIES = 200;
export const REACTION_EMOJIS = ['👍', '🎉', '❤️', '😂', '👏', '🙌'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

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
  'media.device_requested',
  'media.device_applied',
  'media.device_failed',
  'media.noise_requested',
  'media.noise_applied',
  'media.noise_failed',
  'media.error',
  'chat.message',
  'reaction.sent',
  'hand.raised',
  'hand.lowered',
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

/**
 * Room social traffic carried on the existing `canPublishData` grant.
 * Sender identity and display name always come from the LiveKit participant,
 * never from these payloads.
 */
export type RoomDataMessage =
  | { kind: 'chat'; id: string; text: string; ts: number }
  | { kind: 'reaction'; id: string; emoji: ReactionEmoji; ts: number }
  | { kind: 'hand'; raised: boolean; ts: number }
  | { kind: 'hand.state'; hands: Array<{ identity: string; raised: boolean }> };

const REACTION_EMOJI_SET: ReadonlySet<string> = new Set(REACTION_EMOJIS);
const ROOM_MESSAGE_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const MAX_RAW_CHAT_INPUT = 4000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validMessageId(value: unknown): value is string {
  return typeof value === 'string' && ROOM_MESSAGE_ID.test(value);
}

function validTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Trim, collapse any line breaks/tabs to single spaces, and enforce 1-500 chars. */
export function normalizeChatText(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_RAW_CHAT_INPUT) return null;
  const text = value.replace(/\s+/g, ' ').trim();
  const length = Array.from(text).length;
  if (length === 0 || length > MAX_CHAT_LENGTH) return null;
  return text;
}

export function parseRoomData(input: unknown): RoomDataMessage | null {
  if (!isPlainObject(input)) return null;
  switch (input.kind) {
    case 'chat': {
      const text = normalizeChatText(input.text);
      if (text === null || !validMessageId(input.id) || !validTimestamp(input.ts)) return null;
      return { kind: 'chat', id: input.id, text, ts: input.ts };
    }
    case 'reaction': {
      if (typeof input.emoji !== 'string' || !REACTION_EMOJI_SET.has(input.emoji)) return null;
      if (!validMessageId(input.id) || !validTimestamp(input.ts)) return null;
      return { kind: 'reaction', id: input.id, emoji: input.emoji as ReactionEmoji, ts: input.ts };
    }
    case 'hand': {
      if (typeof input.raised !== 'boolean' || !validTimestamp(input.ts)) return null;
      return { kind: 'hand', raised: input.raised, ts: input.ts };
    }
    case 'hand.state': {
      if (!Array.isArray(input.hands)) return null;
      const hands: Array<{ identity: string; raised: boolean }> = [];
      for (const entry of input.hands.slice(0, MAX_HAND_STATE_ENTRIES)) {
        if (!isPlainObject(entry)) continue;
        if (typeof entry.identity !== 'string') continue;
        const identity = entry.identity.trim();
        if (identity.length === 0 || identity.length > 80 || CONTROL_CHARS.test(identity)) continue;
        if (typeof entry.raised !== 'boolean') continue;
        hands.push({ identity, raised: entry.raised });
      }
      return { kind: 'hand.state', hands };
    }
    default:
      return null;
  }
}

const roomDataEncoder = new TextEncoder();
const roomDataDecoder = new TextDecoder();

export function encodeRoomData(message: RoomDataMessage): Uint8Array<ArrayBuffer> {
  return roomDataEncoder.encode(JSON.stringify(message));
}

export function decodeRoomData(payload: Uint8Array): RoomDataMessage | null {
  if (!(payload instanceof Uint8Array) || payload.byteLength === 0 || payload.byteLength > MAX_ROOM_MESSAGE_BYTES) {
    return null;
  }
  try {
    return parseRoomData(JSON.parse(roomDataDecoder.decode(payload)));
  } catch {
    return null;
  }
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
