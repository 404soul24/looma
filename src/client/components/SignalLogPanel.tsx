import { useEffect, useMemo, useRef } from 'react';
import type { SignalEvent } from '../../shared/protocol';
import { Icon } from './Icon';

interface SignalLogPanelProps {
  entries: SignalEvent[];
}

function timeOf(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  return date.toLocaleTimeString('en-GB', { hour12: false });
}

function shortId(actor: string): string {
  return actor.startsWith('p_') && actor.length > 8 ? `${actor.slice(0, 6)}…` : actor;
}

function describe(entry: SignalEvent): string {
  const detail = entry.detail;
  const value = (key: string) => (detail[key] === undefined ? '' : String(detail[key]));
  switch (entry.type) {
    case 'connection.state_changed': {
      const reason = value('reason');
      const arrow = value('previous') ? `${value('previous')} → ${value('state')}` : `→ ${value('state')}`;
      return reason ? `${arrow} (${reason})` : arrow;
    }
    case 'participant.joined':
      return detail.remote === true ? 'remote participant' : 'local participant';
    case 'participant.left':
      return 'remote participant';
    case 'track.published':
    case 'track.unpublished':
      return `${value('kind')} · ${value('source')}`;
    case 'track.subscribed':
    case 'track.unsubscribed':
      return `${value('kind')} · ${value('source')} · ${value('trackSid')}`;
    case 'track.muted':
      return `${value('source')} now muted`;
    case 'track.unmuted':
      return `${value('source')} live again`;
    case 'media.mute_requested':
      return detail.enabled === true ? 'unmute requested' : 'mute requested';
    case 'media.mute_applied':
      return detail.enabled === true ? 'microphone live' : 'microphone muted';
    case 'media.mute_failed':
      return `failed: ${value('errorName') || value('errorMessage') || 'unknown'}`;
    case 'media.camera_requested':
      return detail.enabled === true ? 'camera on requested' : 'camera off requested';
    case 'media.camera_applied':
      return detail.enabled === true ? 'camera live' : 'camera off';
    case 'media.camera_failed':
      return `failed: ${value('errorName') || value('errorMessage') || 'unknown'}`;
    case 'media.error':
      return `${value('context')}: ${value('errorMessage') || value('errorName')}`;
    case 'room.left':
      return 'left the room';
    default:
      return '';
  }
}

function familyOf(type: string): string {
  if (type.endsWith('_failed') || type === 'media.error') return 'error';
  if (type.startsWith('media.')) return 'media';
  if (type.startsWith('connection.') || type.startsWith('participant.') || type === 'room.left') return 'room';
  return 'track';
}

export function SignalLogPanel({ entries }: SignalLogPanelProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const visible = useMemo(() => entries.slice(-80), [entries]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [visible.length]);

  return (
    <aside className="log-panel" data-testid="log-panel" aria-label="Signaling log">
      <header className="log-header">
        <div>
          <h2 className="log-title">Signaling log</h2>
          <p className="log-sub">POST /api/events → app-events.jsonl</p>
        </div>
        <span className="log-count" data-testid="log-count">
          {entries.length} {entries.length === 1 ? 'event' : 'events'}
        </span>
      </header>

      <ol className="log-list" ref={listRef} data-testid="log-list">
        {visible.length === 0 && (
          <li className="log-empty">
            <Icon name="alert" size={16} />
            No signaling events yet.
          </li>
        )}
        {visible.map((entry, index) => (
          <li
            key={`${entry.ts}-${index}-${entry.type}`}
            className={`log-entry log-entry--${familyOf(entry.type)}`}
            data-testid="log-entry"
            data-event-type={entry.type}
            data-actor={entry.actor}
          >
            <span className="log-time">{timeOf(entry.ts)}</span>
            <span className="log-dot" aria-hidden="true" />
            <div className="log-body">
              <div className="log-line">
                <code className="log-type">{entry.type}</code>
                <span className="log-actor">
                  {String(entry.detail.name ?? entry.actor)} · {shortId(entry.actor)}
                </span>
              </div>
              <p className="log-detail">{describe(entry)}</p>
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
