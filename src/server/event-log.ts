import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { SignalEvent } from '../shared/protocol';

export type EventFields = Omit<SignalEvent, 'ts'>;

/**
 * Single JSONL writer. Appends are synchronous so a line is on disk before the
 * HTTP response or state change that produced it is acknowledged, and so an
 * abrupt shutdown cannot lose the tail of the log.
 */
export class EventLog {
  readonly path: string;

  constructor(path: string) {
    this.path = resolve(path);
    mkdirSync(dirname(this.path), { recursive: true });
  }

  append(event: EventFields): SignalEvent {
    const entry: SignalEvent = {
      ts: new Date().toISOString(),
      actor: event.actor,
      room: event.room,
      type: event.type,
      detail: event.detail,
    };
    try {
      appendFileSync(this.path, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (error) {
      // Keep the room usable even if the disk is unhappy, but make it visible.
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[looma] failed to append event log: ${message}`);
    }
    return entry;
  }
}
