import { useEffect, useMemo, useRef } from 'react';
import type { SignalEvent } from '../shared/protocol';
import { cn } from '../lib/utils';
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
    case 'chat.message':
      return value('text');
    case 'reaction.sent':
      return `${value('emoji')} emoji burst`;
    case 'hand.raised':
      return 'raised hand · persistent badge';
    case 'hand.lowered':
      return 'lowered hand';
    case 'room.left':
      return 'left the room';
    default:
      return '';
  }
}

type Family = 'error' | 'media' | 'room' | 'track' | 'social';

function familyOf(type: string): Family {
  if (type.endsWith('_failed') || type === 'media.error') return 'error';
  if (type.startsWith('media.')) return 'media';
  if (type.startsWith('chat.') || type.startsWith('reaction.') || type.startsWith('hand.')) return 'social';
  if (type.startsWith('connection.') || type.startsWith('participant.') || type === 'room.left') return 'room';
  return 'track';
}

const FAMILY_DOT: Record<Family, string> = {
  error: 'bg-[#E5484D]',
  media: 'bg-[#22C55E]',
  room: 'bg-[#818CF8]',
  track: 'bg-[#6366F1]',
  social: 'bg-[#FBBF24]',
};

const FAMILY_TYPE: Record<Family, string> = {
  error: 'text-red-300',
  media: 'text-emerald-300',
  room: 'text-[#A5B4FC]',
  track: 'text-[#A5B4FC]',
  social: 'text-[#FDE68A]',
};

export function SignalLogPanel({ entries }: SignalLogPanelProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const visible = useMemo(() => entries.slice(-80), [entries]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [visible.length]);

  return (
    <aside
      className="log-scroll flex min-h-0 flex-col rounded-[18px] border border-white/10 bg-[#12161E] p-[18px] max-lg:max-h-[300px] lg:flex-1"
      data-testid="log-panel"
      aria-label="Signaling log"
    >
      <header className="flex items-start justify-between gap-2.5 pb-2.5">
        <div>
          <div className="mb-1 text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#A5B4FC]">
            LiveKit signaling
          </div>
          <h2 className="text-[22px] font-bold leading-tight tracking-tight text-zinc-100">Signaling log</h2>
          <p className="mt-1 text-[10px] text-zinc-500">POST /api/events → app-events.jsonl</p>
        </div>
        <span
          className="flex-none rounded-full border border-white/10 bg-[#1A2029] px-2.5 py-1 text-[10px] font-bold text-zinc-400"
          data-testid="log-count"
        >
          {entries.length} {entries.length === 1 ? 'event' : 'events'}
        </span>
      </header>

      <ol ref={listRef} className="log-scroll min-h-0 flex-1 overflow-y-auto" data-testid="log-list">
        {visible.length === 0 && (
          <li className="flex items-center gap-2 border-t border-white/[0.07] py-3 text-xs text-zinc-500">
            <Icon name="alert" size={16} />
            No signaling events yet.
          </li>
        )}
        {visible.map((entry, index) => {
          const family = familyOf(entry.type);
          return (
            <li
              key={`${entry.ts}-${index}-${entry.type}`}
              className="grid grid-cols-[52px_6px_minmax(0,1fr)] items-start gap-2 border-t border-white/[0.07] py-[9px]"
              data-testid="log-entry"
              data-event-type={entry.type}
              data-actor={entry.actor}
            >
              <span className="pt-0.5 text-[10px] tabular-nums text-zinc-500">{timeOf(entry.ts)}</span>
              <span className={cn('mt-[5px] h-[5px] w-[5px] rounded-full', FAMILY_DOT[family])} aria-hidden="true" />
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <code className={cn('text-[11px] font-bold tracking-tight', FAMILY_TYPE[family])}>{entry.type}</code>
                  <span className="truncate text-[10px] text-zinc-500">
                    {String(entry.detail.name ?? entry.actor)} · {shortId(entry.actor)}
                  </span>
                </div>
                <p className="text-[11.5px] leading-snug text-zinc-400">{describe(entry)}</p>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-none items-center justify-between border-t border-white/10 pt-2.5 text-[10px] text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" aria-hidden="true" />
          Live tail
        </span>
        <span>app-events.jsonl</span>
      </div>
    </aside>
  );
}
