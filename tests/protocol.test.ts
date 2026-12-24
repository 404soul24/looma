import { describe, expect, it } from 'vitest';
import {
  TOKEN_TTL_SECONDS,
  initialsFor,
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
