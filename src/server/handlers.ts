import {
  ROOM_SLUG_PATTERN,
  validateClientEvent,
  validateJoinInput,
} from '../shared/protocol';
import { EventLog } from './event-log';
import { issueJoinGrant, type LoomaConfig } from './livekit-token';

export interface HandlerResult {
  status: number;
  body?: unknown;
}

export function safeRoomForLog(value: unknown): string {
  return typeof value === 'string' && ROOM_SLUG_PATTERN.test(value) ? value : 'invalid';
}

function shortText(value: unknown, max = 64): string | undefined {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

export function handleHealth(config: LoomaConfig): HandlerResult {
  return {
    status: 200,
    body: { ok: true, service: 'looma', livekitUrl: config.livekitUrl },
  };
}

export async function handleTokenPost(
  config: LoomaConfig,
  events: EventLog,
  rawBody: unknown,
): Promise<HandlerResult> {
  const parsed = validateJoinInput(rawBody);
  if (!parsed.ok) {
    const body = (rawBody ?? {}) as Record<string, unknown>;
    events.append({
      actor: 'server',
      room: safeRoomForLog(body.room),
      type: 'token.rejected',
      detail: {
        reason: parsed.error,
        field: parsed.field,
        name: shortText(body.name, 64),
        roomInput: shortText(body.room, 64),
      },
    });
    return { status: 400, body: { error: parsed.error, field: parsed.field } };
  }

  try {
    const { grant } = await issueJoinGrant({ config, events, input: parsed.value });
    return { status: 200, body: grant };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    console.error(`[looma] token issuance failed: ${message}`);
    events.append({
      actor: 'server',
      room: parsed.value.room,
      type: 'token.rejected',
      detail: { reason: 'issuance_failed', name: parsed.value.name },
    });
    return { status: 500, body: { error: 'Could not issue a join token. Try again.' } };
  }
}

export function handleEventsPost(events: EventLog, rawBody: unknown): HandlerResult {
  const parsed = validateClientEvent(rawBody);
  if (!parsed.ok) {
    const body = (rawBody ?? {}) as Record<string, unknown>;
    events.append({
      actor: 'server',
      room: safeRoomForLog(body.room),
      type: 'event.rejected',
      detail: { reason: parsed.error, eventType: shortText(body.type, 64) },
    });
    return { status: 400, body: { error: parsed.error } };
  }
  events.append(parsed.value);
  return { status: 204 };
}

export function handleMalformedJson(
  events: EventLog,
  route: 'token' | 'events',
): HandlerResult {
  events.append({
    actor: 'server',
    room: 'invalid',
    type: route === 'token' ? 'token.rejected' : 'event.rejected',
    detail: { reason: 'malformed_json' },
  });
  return { status: 400, body: { error: 'Request body must be valid JSON.' } };
}
