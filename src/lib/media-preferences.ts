import type { AudioCaptureOptions, VideoCaptureOptions } from 'livekit-client';

/** Device choices carried from the lobby haircheck into the room. */
export interface DeviceSelection {
  microphoneId?: string;
  cameraId?: string;
  speakerId?: string;
}

export interface CallPreferences {
  floatActiveSpeaker: boolean;
  noiseSuppression: boolean;
}

export const DEFAULT_CALL_PREFERENCES: Readonly<CallPreferences> = Object.freeze({
  floatActiveSpeaker: false,
  noiseSuppression: true,
});

export const CALL_PREFERENCES_STORAGE_KEY = 'looma.callPreferences.v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function cleanDeviceId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function parseCallPreferences(raw: string | null | undefined): CallPreferences {
  if (!raw) return { ...DEFAULT_CALL_PREFERENCES };
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ...DEFAULT_CALL_PREFERENCES };
    }
    const record = value as Record<string, unknown>;
    return {
      floatActiveSpeaker:
        typeof record.floatActiveSpeaker === 'boolean'
          ? record.floatActiveSpeaker
          : DEFAULT_CALL_PREFERENCES.floatActiveSpeaker,
      noiseSuppression:
        typeof record.noiseSuppression === 'boolean'
          ? record.noiseSuppression
          : DEFAULT_CALL_PREFERENCES.noiseSuppression,
    };
  } catch {
    return { ...DEFAULT_CALL_PREFERENCES };
  }
}

export function readCallPreferences(storage: StorageLike | null = defaultStorage()): CallPreferences {
  if (!storage) return { ...DEFAULT_CALL_PREFERENCES };
  try {
    return parseCallPreferences(storage.getItem(CALL_PREFERENCES_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_CALL_PREFERENCES };
  }
}

export function writeCallPreferences(
  preferences: CallPreferences,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(CALL_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Storage can be blocked in private modes; preferences still live for the session.
  }
}

/**
 * Echo cancellation and auto gain control always stay on; only noise
 * suppression follows the user's switch.
 */
export function audioCaptureOptions(noiseSuppression: boolean, deviceId?: string): AudioCaptureOptions {
  const id = cleanDeviceId(deviceId);
  return {
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression,
    ...(id ? { deviceId: { exact: id } } : {}),
  };
}

export function videoCaptureOptions(deviceId?: string): VideoCaptureOptions {
  const id = cleanDeviceId(deviceId);
  return id ? { deviceId: { exact: id } } : {};
}
