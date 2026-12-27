import { initialsFor } from '../shared/protocol';
import { cn } from '../lib/utils';
import { Icon } from './Icon';

export interface RosterParticipant {
  identity: string;
  name: string;
  isLocal: boolean;
  micMuted: boolean;
  handRaised: boolean;
}

interface RosterProps {
  participants: RosterParticipant[];
}

/** Persistent room roster: everyone present, mic state, and raised-hand pills. */
export function Roster({ participants }: RosterProps) {
  const count = participants.length;
  return (
    <aside
      className="flex flex-none flex-col rounded-[18px] border border-white/10 bg-[#12161E] px-3.5 py-3"
      data-testid="roster-panel"
      aria-label="Room roster"
    >
      <header className="flex items-center justify-between gap-2 pb-2">
        <div>
          <div className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#A5B4FC]">In this room</div>
          <h2 className="text-[16px] font-bold leading-tight tracking-tight text-zinc-100">Roster</h2>
        </div>
        <span
          className="flex-none rounded-full border border-white/10 bg-[#1A2029] px-2.5 py-1 text-[10px] font-bold text-zinc-400"
          data-testid="roster-count"
        >
          {count} {count === 1 ? 'person' : 'people'}
        </span>
      </header>
      <ul
        className="log-scroll flex gap-2 overflow-x-auto pb-0.5 lg:flex-col lg:gap-1.5 lg:overflow-visible lg:pb-0"
        data-testid="roster-list"
      >
        {participants.map((participant) => (
          <li
            key={participant.identity}
            className="flex flex-none items-center gap-2 rounded-[12px] border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5 lg:w-full"
            data-testid="roster-entry"
            data-identity={participant.identity}
            data-name={participant.name}
            data-local={participant.isLocal ? 'true' : 'false'}
            data-hand-raised={participant.handRaised ? 'true' : 'false'}
            data-mic-muted={participant.micMuted ? 'true' : 'false'}
          >
            <span
              aria-hidden="true"
              className={cn(
                'flex h-7 w-7 flex-none items-center justify-center rounded-full text-[10px] font-bold text-white',
                participant.isLocal ? 'bg-[#6366F1]' : 'bg-[#0F766E]',
              )}
            >
              {initialsFor(participant.name)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[12px] font-semibold text-zinc-100" data-testid="roster-name">
                  {participant.name}
                </span>
                {participant.isLocal && (
                  <span className="flex-none text-[8px] font-extrabold uppercase tracking-[0.08em] text-zinc-500">
                    You
                  </span>
                )}
              </div>
              <div className="text-[9.5px] text-zinc-500" data-testid="roster-mic">
                {participant.micMuted ? 'Mic muted' : 'Mic live'}
              </div>
            </div>
            {participant.handRaised && (
              <span
                className="ml-auto inline-flex flex-none items-center gap-1 rounded-full border border-[#FBBF24]/40 bg-[#FBBF24]/15 px-2 py-1 text-[9px] font-extrabold whitespace-nowrap text-[#FDE68A]"
                data-testid="roster-hand-badge"
              >
                <Icon name="hand" size={10} />
                Hand raised
              </span>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}
