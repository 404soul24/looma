import { describe, expect, it } from 'vitest';
import {
  CLIENT_EVENT_TYPES,
  MAX_CHAT_LENGTH,
  MAX_HAND_STATE_ENTRIES,
  REACTION_EMOJIS,
  ROOM_DATA_TOPIC,
  TOKEN_TTL_SECONDS,
  decodeRoomData,
  encodeRoomData,
  initialsFor,
  normalizeChatText,
  parseRoomData,
  roomInviteUrl,
  validateClientEvent,
  validateJoinInput,
} from '../src/shared/protocol';

describe('validateJoinInput', () => {
  it('accepts a lowercase room slug and trims the display name', () => {
    const result = validateJoinInput({ room: 'looma-demo', name: '  Maya  ' });
    expect(result).toEqual({ ok: true, value: { room: 'looma-demo', name: 'Maya' } });
  });

  it.each(['', 'Looma', '-room', 'has space', 'room_1', 'a'.repeat(49), 'é'])(
    'rejects invalid room slug %j',
    (room) => {
      const result = validateJoinInput({ room, name: 'Maya' });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.field).toBe('room');
    },
  );

  it('accepts the longest room slug and rejects one character more', () => {
    expect(validateJoinInput({ room: 'a'.repeat(48), name: 'Maya' }).ok).toBe(true);
    expect(validateJoinInput({ room: 'a'.repeat(49), name: 'Maya' }).ok).toBe(false);
  });

  it('rejects empty, blank and overlong names', () => {
    for (const name of ['', '   ', 'a'.repeat(33)]) {
      const result = validateJoinInput({ room: 'looma-demo', name });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.field).toBe('name');
    }
    expect(validateJoinInput({ room: 'looma-demo', name: 'a'.repeat(32) }).ok).toBe(true);
    // Length is measured in characters, not UTF-16 code units.
    expect(validateJoinInput({ room: 'looma-demo', name: '😀'.repeat(32) }).ok).toBe(true);
  });

  it('rejects non-object bodies and control characters', () => {
    expect(validateJoinInput(null).ok).toBe(false);
    expect(validateJoinInput('room').ok).toBe(false);
    expect(validateJoinInput({ room: 'looma-demo', name: 'Ma\u0000ya' }).ok).toBe(false);
  });
});

describe('validateClientEvent', () => {
  it('accepts the ephemeral room social event types', () => {
    for (const type of ['chat.message', 'reaction.sent', 'hand.raised', 'hand.lowered']) {
      expect(CLIENT_EVENT_TYPES).toContain(type);
      expect(
        validateClientEvent({ actor: 'p_0123456789abcdef', room: 'looma-demo', type, detail: { name: 'Maya' } }).ok,
      ).toBe(true);
    }
  });

  it('accepts a known client event and fills in an empty detail', () => {
    const result = validateClientEvent({
      actor: 'p_0123456789abcdef',
      room: 'looma-demo',
      type: 'connection.state_changed',
      detail: { state: 'connected' },
    });
    expect(result).toEqual({
      ok: true,
      value: {
        actor: 'p_0123456789abcdef',
        room: 'looma-demo',
        type: 'connection.state_changed',
        detail: { state: 'connected' },
      },
    });
    const bare = validateClientEvent({ actor: 'p_1', room: 'looma-demo', type: 'room.left' });
    expect(bare.ok).toBe(true);
    if (bare.ok) expect(bare.value.detail).toEqual({});
  });

  it('rejects unknown types, bad rooms and oversized details', () => {
    expect(validateClientEvent({ actor: 'a', room: 'looma-demo', type: 'token.issued' }).ok).toBe(false);
    expect(validateClientEvent({ actor: 'a', room: 'Bad Room', type: 'room.left' }).ok).toBe(false);
    expect(validateClientEvent({ actor: '', room: 'looma-demo', type: 'room.left' }).ok).toBe(false);
    expect(
      validateClientEvent({
        actor: 'a',
        room: 'looma-demo',
        type: 'room.left',
        detail: { blob: 'x'.repeat(4000) },
      }).ok,
    ).toBe(false);
    expect(
      validateClientEvent({ actor: 'a', room: 'looma-demo', type: 'room.left', detail: [] }).ok,
    ).toBe(false);
  });
});

describe('room social data protocol', () => {
  it('uses the dedicated looma.room topic and the six-emoji allowlist', () => {
    expect(ROOM_DATA_TOPIC).toBe('looma.room');
    expect(REACTION_EMOJIS).toEqual(['👍', '🎉', '❤️', '😂', '👏', '🙌']);
  });

  it('trims and normalizes chat text to a single line capped at 500 characters', () => {
    expect(normalizeChatText('  hello\n\tworld  ')).toBe('hello world');
    expect(normalizeChatText('   ')).toBeNull();
    expect(normalizeChatText(42)).toBeNull();
    expect(normalizeChatText('a'.repeat(MAX_CHAT_LENGTH))).toBe('a'.repeat(MAX_CHAT_LENGTH));
    expect(normalizeChatText('a'.repeat(MAX_CHAT_LENGTH + 1))).toBeNull();
    // Measured in characters, not UTF-16 code units.
    expect(normalizeChatText('😀'.repeat(MAX_CHAT_LENGTH))).toBe('😀'.repeat(MAX_CHAT_LENGTH));
    expect(normalizeChatText('😀'.repeat(MAX_CHAT_LENGTH + 1))).toBeNull();
  });

  it('accepts valid chat, reaction, hand and hand.state messages', () => {
    expect(parseRoomData({ kind: 'chat', id: 'c-1', text: '  hi there  ', ts: 1766000000000 })).toEqual({
      kind: 'chat',
      id: 'c-1',
      text: 'hi there',
      ts: 1766000000000,
    });
    for (const emoji of REACTION_EMOJIS) {
      expect(parseRoomData({ kind: 'reaction', id: 'r-1', emoji, ts: 10 })).toEqual({
        kind: 'reaction',
        id: 'r-1',
        emoji,
        ts: 10,
      });
    }
    expect(parseRoomData({ kind: 'hand', raised: true, ts: 10 })).toEqual({ kind: 'hand', raised: true, ts: 10 });
    expect(parseRoomData({ kind: 'hand', raised: false, ts: 10 })).toEqual({ kind: 'hand', raised: false, ts: 10 });
    expect(
      parseRoomData({
        kind: 'hand.state',
        hands: [
          { identity: 'p_aaaaaaaaaaaaaaaa', raised: true },
          { identity: 'p_bbbbbbbbbbbbbbbb', raised: false },
        ],
      }),
    ).toEqual({
      kind: 'hand.state',
      hands: [
        { identity: 'p_aaaaaaaaaaaaaaaa', raised: true },
        { identity: 'p_bbbbbbbbbbbbbbbb', raised: false },
      ],
    });
  });

  it('rejects malformed chat and reaction payloads', () => {
    const bad = [
      null,
      'chat',
      [],
      { kind: 'unknown' },
      { kind: 'chat', id: 'c-1', text: '   ', ts: 10 },
      { kind: 'chat', id: 'c-1', text: 'hi', ts: 0 },
      { kind: 'chat', id: 'c-1', text: 'hi', ts: Number.NaN },
      { kind: 'chat', id: '', text: 'hi', ts: 10 },
      { kind: 'chat', id: 'has space', text: 'hi', ts: 10 },
      { kind: 'chat', id: 'x'.repeat(81), text: 'hi', ts: 10 },
      { kind: 'chat', id: 'c-1', text: 99, ts: 10 },
      { kind: 'reaction', id: 'r-1', emoji: '💩', ts: 10 },
      { kind: 'reaction', id: 'r-1', emoji: '👍', ts: -1 },
      { kind: 'reaction', id: 'r-1', emoji: '👍', ts: '10' },
      { kind: 'hand', raised: 'yes', ts: 10 },
      { kind: 'hand', raised: true },
      { kind: 'hand.state', hands: 'nope' },
    ];
    for (const input of bad) expect(parseRoomData(input)).toBeNull();
  });

  it('drops malformed hand.state entries and caps snapshot size', () => {
    const parsed = parseRoomData({
      kind: 'hand.state',
      hands: [
        { identity: ' p_ok ', raised: true },
        { identity: '', raised: true },
        { identity: 'p_bad', raised: 'yes' },
        'junk',
        { identity: 'p_ok2', raised: false },
      ],
    });
    expect(parsed).toEqual({
      kind: 'hand.state',
      hands: [
        { identity: 'p_ok', raised: true },
        { identity: 'p_ok2', raised: false },
      ],
    });
    const many = Array.from({ length: MAX_HAND_STATE_ENTRIES + 5 }, (_, index) => ({
      identity: `p_${index}`,
      raised: true,
    }));
    const capped = parseRoomData({ kind: 'hand.state', hands: many });
    expect(capped?.kind).toBe('hand.state');
    if (capped?.kind === 'hand.state') expect(capped.hands).toHaveLength(MAX_HAND_STATE_ENTRIES);
  });

  it('round-trips through bytes and rejects garbage or oversized payloads', () => {
    const message = { kind: 'reaction', id: 'r-9', emoji: '🎉', ts: 123 } as const;
    expect(decodeRoomData(encodeRoomData(message))).toEqual(message);
    expect(decodeRoomData(new TextEncoder().encode('{not json'))).toBeNull();
    expect(decodeRoomData(new TextEncoder().encode('{"kind":"reaction","id":"r","emoji":"💩","ts":1}'))).toBeNull();
    expect(decodeRoomData(new Uint8Array(0))).toBeNull();
    expect(decodeRoomData(new Uint8Array(9000))).toBeNull();
  });
});

describe('helpers', () => {
  it('builds initials from one or two words', () => {
    expect(initialsFor('Maya')).toBe('M');
    expect(initialsFor('Maya Lin')).toBe('ML');
    expect(initialsFor('  ana  maria  silva ')).toBe('AS');
    expect(initialsFor('   ')).toBe('?');
  });

  it('builds an invite url with only the room query', () => {
    expect(roomInviteUrl('http://127.0.0.1:3001/?name=Maya&room=old#x', 'looma-demo')).toBe(
      'http://127.0.0.1:3001/?room=looma-demo',
    );
  });

  it('keeps the token lifetime at two hours', () => {
    expect(TOKEN_TTL_SECONDS).toBe(7200);
  });
});
