/**
 * Pure call-control rules shared by the room keyboard handlers and tests.
 * Keeping the decisions here means the browser listeners stay thin.
 */

export interface ShortcutTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

export type ToggleShortcut = 'toggleMic' | 'toggleCamera' | 'toggleHand';

export type ResolvedShortcut =
  | { type: 'toggle'; action: ToggleShortcut }
  | { type: 'push-to-talk' };

export interface ShortcutKeyEvent {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
  target?: unknown;
}

function asTargetLike(value: unknown): ShortcutTargetLike | null {
  if (typeof value !== 'object' || value === null) return null;
  return value as ShortcutTargetLike;
}

function tagNameOf(target: ShortcutTargetLike): string {
  return typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
}

function attributeOf(target: ShortcutTargetLike, name: string): string | null {
  return typeof target.getAttribute === 'function' ? target.getAttribute(name) : null;
}

/** True while the user is typing, so letter keys and Space must stay native. */
export function isTypingTarget(value: unknown): boolean {
  const target = asTargetLike(value);
  if (!target) return false;
  const tag = tagNameOf(target);
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable === true) return true;
  const editable = attributeOf(target, 'contenteditable');
  return editable !== null && editable !== undefined && editable.toLowerCase() !== 'false';
}

/** Buttons activate on Space natively; never hijack Space for push-to-talk. */
export function isButtonLikeTarget(value: unknown): boolean {
  const target = asTargetLike(value);
  if (!target) return false;
  const tag = tagNameOf(target);
  if (tag === 'BUTTON' || tag === 'A') return true;
  if (tag === 'INPUT') {
    const type = (attributeOf(target, 'type') ?? '').toLowerCase();
    return type === 'button' || type === 'submit' || type === 'reset' || type === 'checkbox' || type === 'radio';
  }
  return (attributeOf(target, 'role') ?? '').toLowerCase() === 'button';
}

export function isPushToTalkKey(event: { key?: string; code?: string }): boolean {
  return event.code === 'Space' || event.key === ' ' || event.key === 'Spacebar';
}

/**
 * Decide what a keydown means for call controls. Returns null when the key
 * belongs to the browser, a form field, or a focused button.
 */
export function resolveShortcut(
  event: ShortcutKeyEvent,
  activeElement?: unknown,
): ResolvedShortcut | null {
  if (event.defaultPrevented || event.repeat) return null;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  if (isTypingTarget(event.target) || isTypingTarget(activeElement)) return null;

  if (isPushToTalkKey(event)) {
    if (isButtonLikeTarget(event.target) || isButtonLikeTarget(activeElement)) return null;
    return { type: 'push-to-talk' };
  }

  const key = event.key.toLowerCase();
  if (key === 'm') return { type: 'toggle', action: 'toggleMic' };
  if (key === 'v') return { type: 'toggle', action: 'toggleCamera' };
  if (key === 'h') return { type: 'toggle', action: 'toggleHand' };
  return null;
}

export const SPEAKING_AUDIO_LEVEL_MIN = 0.001;

export interface SpeakerLevel {
  identity: string;
  audioLevel: number;
}

/** Rank active speakers by their LiveKit audioLevel, loudest first. */
export function rankedActiveSpeakers<T extends SpeakerLevel>(
  speakers: readonly T[],
  minLevel = SPEAKING_AUDIO_LEVEL_MIN,
): T[] {
  return speakers
    .filter((speaker) => Number.isFinite(speaker.audioLevel) && speaker.audioLevel > minLevel)
    .slice()
    .sort((a, b) => b.audioLevel - a.audioLevel);
}

/**
 * Pick the loudest current speaker that is still in the room. Used for the
 * floating featured slot when a call has a larger grid.
 */
export function pickFloatingIdentity(
  ranked: readonly SpeakerLevel[],
  candidates: readonly { identity: string }[],
): string | null {
  for (const speaker of ranked) {
    if (candidates.some((candidate) => candidate.identity === speaker.identity)) {
      return speaker.identity;
    }
  }
  return null;
}

/** Move the featured participant to index 0 without disturbing the rest. */
export function orderWithFeatured<T extends { identity: string }>(
  items: readonly T[],
  featuredIdentity: string | null,
): T[] {
  if (!featuredIdentity) return [...items];
  const index = items.findIndex((item) => item.identity === featuredIdentity);
  if (index <= 0) return [...items];
  return [items[index]!, ...items.slice(0, index), ...items.slice(index + 1)];
}
