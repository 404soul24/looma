import { describe, expect, it } from 'vitest';
import {
  orderWithFeatured,
  pickFloatingIdentity,
  rankedActiveSpeakers,
  resolveShortcut,
} from '../src/lib/call-controls';
import {
  CALL_PREFERENCES_STORAGE_KEY,
  DEFAULT_CALL_PREFERENCES,
  audioCaptureOptions,
  cleanDeviceId,
  parseCallPreferences,
  readCallPreferences,
  videoCaptureOptions,
  writeCallPreferences,
} from '../src/lib/media-preferences';
import { groupDeviceOptions } from '../src/lib/media-devices';
import { CLIENT_EVENT_TYPES } from '../src/shared/protocol';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe('call shortcut resolution', () => {
  it('maps M, V, H and Space when nothing is focused', () => {
    expect(resolveShortcut({ key: 'm' })).toEqual({ type: 'toggle', action: 'toggleMic' });
    expect(resolveShortcut({ key: 'V' })).toEqual({ type: 'toggle', action: 'toggleCamera' });
    expect(resolveShortcut({ key: 'h' })).toEqual({ type: 'toggle', action: 'toggleHand' });
    expect(resolveShortcut({ key: ' ', code: 'Space' })).toEqual({ type: 'push-to-talk' });
  });

  it('ignores shortcuts while typing in inputs, textareas, selects and contenteditable', () => {
    for (const target of [
      { tagName: 'INPUT' },
      { tagName: 'TEXTAREA' },
      { tagName: 'SELECT' },
      { tagName: 'DIV', isContentEditable: true },
      { tagName: 'DIV', getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null) },
    ]) {
      expect(resolveShortcut({ key: 'm', target })).toBeNull();
      expect(resolveShortcut({ key: ' ', code: 'Space', target })).toBeNull();
    }
    expect(
      resolveShortcut({ key: 'm', target: { tagName: 'BUTTON' } }, { tagName: 'INPUT' }),
    ).toBeNull();
  });

  it('does not hijack Space on a focused button, link or role=button', () => {
    expect(resolveShortcut({ key: ' ', code: 'Space', target: { tagName: 'BUTTON' } })).toBeNull();
    expect(resolveShortcut({ key: ' ', code: 'Space' }, { tagName: 'BUTTON' })).toBeNull();
    expect(resolveShortcut({ key: ' ', code: 'Space' }, { tagName: 'A' })).toBeNull();
    expect(
      resolveShortcut({ key: ' ', code: 'Space' }, { tagName: 'DIV', getAttribute: () => 'button' }),
    ).toBeNull();
    // Letter shortcuts still work while a button is focused.
    expect(resolveShortcut({ key: 'm' }, { tagName: 'BUTTON' })).toEqual({
      type: 'toggle',
      action: 'toggleMic',
    });
  });

  it('ignores repeats, modifiers and already-handled events', () => {
    expect(resolveShortcut({ key: 'm', repeat: true })).toBeNull();
    expect(resolveShortcut({ key: 'm', ctrlKey: true })).toBeNull();
    expect(resolveShortcut({ key: 'm', metaKey: true })).toBeNull();
    expect(resolveShortcut({ key: 'm', altKey: true })).toBeNull();
    expect(resolveShortcut({ key: 'M', shiftKey: true })).toBeNull();
    expect(resolveShortcut({ key: 'm', defaultPrevented: true })).toBeNull();
    expect(resolveShortcut({ key: 'x' })).toBeNull();
  });
});

describe('active speaker ranking and float ordering', () => {
  it('ranks speakers loudest first and filters silence', () => {
    const ranked = rankedActiveSpeakers([
      { identity: 'a', audioLevel: 0.2 },
      { identity: 'b', audioLevel: 0 },
      { identity: 'c', audioLevel: 0.6 },
      { identity: 'd', audioLevel: Number.NaN },
    ]);
    expect(ranked.map((speaker) => speaker.identity)).toEqual(['c', 'a']);
  });

  it('picks the loudest speaker that is still a grid candidate', () => {
    const ranked = [
      { identity: 'gone', audioLevel: 0.9 },
      { identity: 'b', audioLevel: 0.4 },
    ];
    expect(pickFloatingIdentity(ranked, [{ identity: 'a' }, { identity: 'b' }])).toBe('b');
    expect(pickFloatingIdentity(ranked, [{ identity: 'a' }])).toBeNull();
  });

  it('moves the featured identity to the front without reordering the rest', () => {
    const items = [{ identity: 'a' }, { identity: 'b' }, { identity: 'c' }];
    expect(orderWithFeatured(items, 'c').map((item) => item.identity)).toEqual(['c', 'a', 'b']);
    expect(orderWithFeatured(items, 'a').map((item) => item.identity)).toEqual(['a', 'b', 'c']);
    expect(orderWithFeatured(items, null).map((item) => item.identity)).toEqual(['a', 'b', 'c']);
    expect(orderWithFeatured(items, 'unknown').map((item) => item.identity)).toEqual(['a', 'b', 'c']);
  });
});

describe('call preferences', () => {
  it('defaults float off and noise suppression on', () => {
    expect(DEFAULT_CALL_PREFERENCES).toEqual({ floatActiveSpeaker: false, noiseSuppression: true });
    expect(parseCallPreferences(null)).toEqual(DEFAULT_CALL_PREFERENCES);
    expect(parseCallPreferences('not json')).toEqual(DEFAULT_CALL_PREFERENCES);
    expect(parseCallPreferences('[]')).toEqual(DEFAULT_CALL_PREFERENCES);
  });

  it('reads back only boolean fields and falls back per field', () => {
    expect(parseCallPreferences('{"floatActiveSpeaker":true,"noiseSuppression":"yes"}')).toEqual({
      floatActiveSpeaker: true,
      noiseSuppression: true,
    });
    expect(parseCallPreferences('{"floatActiveSpeaker":false,"noiseSuppression":false}')).toEqual({
      floatActiveSpeaker: false,
      noiseSuppression: false,
    });
  });

  it('persists preferences under the versioned key', () => {
    const storage = memoryStorage();
    writeCallPreferences({ floatActiveSpeaker: true, noiseSuppression: false }, storage);
    expect(storage.getItem(CALL_PREFERENCES_STORAGE_KEY)).toBe(
      '{"floatActiveSpeaker":true,"noiseSuppression":false}',
    );
    expect(readCallPreferences(storage)).toEqual({ floatActiveSpeaker: true, noiseSuppression: false });
  });

  it('survives unavailable storage', () => {
    expect(readCallPreferences(null)).toEqual(DEFAULT_CALL_PREFERENCES);
    expect(() =>
      writeCallPreferences({ floatActiveSpeaker: true, noiseSuppression: true }, null),
    ).not.toThrow();
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readCallPreferences(throwing)).toEqual(DEFAULT_CALL_PREFERENCES);
    expect(() =>
      writeCallPreferences({ floatActiveSpeaker: true, noiseSuppression: true }, throwing),
    ).not.toThrow();
  });

  it('keeps echo cancellation and auto gain on while noise suppression follows the switch', () => {
    expect(audioCaptureOptions(true)).toEqual({
      echoCancellation: true,
      autoGainControl: true,
      noiseSuppression: true,
    });
    expect(audioCaptureOptions(false, 'mic-2')).toEqual({
      echoCancellation: true,
      autoGainControl: true,
      noiseSuppression: false,
      deviceId: { exact: 'mic-2' },
    });
    expect(videoCaptureOptions('  ')).toEqual({});
    expect(videoCaptureOptions('cam-1')).toEqual({ deviceId: { exact: 'cam-1' } });
    expect(cleanDeviceId('  abc  ')).toBe('abc');
    expect(cleanDeviceId('')).toBeUndefined();
  });
});

describe('device grouping and protocol events', () => {
  it('groups devices by kind with fallback labels and skips duplicates', () => {
    const grouped = groupDeviceOptions([
      { kind: 'audioinput', deviceId: 'mic-a', label: '' },
      { kind: 'audioinput', deviceId: 'mic-b', label: 'USB Mic' },
      { kind: 'audioinput', deviceId: 'mic-a', label: 'Duplicate' },
      { kind: 'videoinput', deviceId: 'cam-a', label: '  ' },
      { kind: 'audiooutput', deviceId: 'spk-a', label: 'Speakers' },
      { kind: 'audioinput', deviceId: '', label: 'Empty id' },
    ]);
    expect(grouped.microphones).toEqual([
      { deviceId: 'mic-a', label: 'Microphone 1' },
      { deviceId: 'mic-b', label: 'USB Mic' },
    ]);
    expect(grouped.cameras).toEqual([{ deviceId: 'cam-a', label: 'Camera 1' }]);
    expect(grouped.speakers).toEqual([{ deviceId: 'spk-a', label: 'Speakers' }]);
  });

  it('whitelists device and noise logging events for the event endpoint', () => {
    for (const type of [
      'media.device_requested',
      'media.device_applied',
      'media.device_failed',
      'media.noise_requested',
      'media.noise_applied',
      'media.noise_failed',
    ]) {
      expect(CLIENT_EVENT_TYPES).toContain(type);
    }
  });
});
