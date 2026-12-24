import type { ClientEventInput, ClientEventType, SignalEvent } from '../../shared/protocol';

export interface EventActor {
  identity: string;
  name: string;
}

/**
 * Local signal log mirror. Appends each event to the in-app panel immediately
 * and ships it to POST /api/events in strict order (one request at a time) so
 * the JSONL file reads in the same order the room produced it.
 */
export class SignalLogger {
  private entries: SignalEvent[] = [];
  private readonly listeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  private readonly actor: EventActor;

  constructor(
    private readonly room: string,
    actor: EventActor,
  ) {
    this.actor = actor;
  }

  log(type: ClientEventType, detail: Record<string, unknown> = {}, actor?: Partial<EventActor>): void {
    const who: EventActor = {
      identity: actor?.identity ?? this.actor.identity,
      name: actor?.name ?? this.actor.name,
    };
    const entry: SignalEvent = {
      ts: new Date().toISOString(),
      actor: who.identity,
      room: this.room,
      type,
      detail: { ...detail, name: who.name },
    };
    this.entries = [...this.entries, entry];
    for (const listener of this.listeners) listener();

    const payload: ClientEventInput = {
      actor: entry.actor,
      room: entry.room,
      type,
      detail: entry.detail,
    };
    this.queue = this.queue.then(async () => {
      try {
        const response = await fetch('/api/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true,
        });
        if (!response.ok) {
          console.warn(`[looma] event log rejected ${type}: HTTP ${response.status}`);
        }
      } catch {
        console.warn(`[looma] could not deliver event ${type} to /api/events`);
      }
    });
  }

  flush(): Promise<void> {
    return this.queue;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SignalEvent[] => this.entries;
}
