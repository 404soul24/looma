import { REACTION_EMOJIS, type ReactionEmoji } from '../shared/protocol';

export const REACTION_BURST_MS = 2400;
export const MAX_BURSTS_PER_SENDER = 4;

export interface ReactionBurst {
  id: string;
  emoji: ReactionEmoji;
  senderIdentity: string;
  senderName: string;
  own: boolean;
  /** Anchor inside the stage, as percentages, captured when the burst fires. */
  xPct: number;
  yPct: number;
}

interface ReactionPaletteProps {
  onReact: (emoji: ReactionEmoji) => void;
}

/** Floating quick-reaction palette; one tap fires and closes it. */
export function ReactionPalette({ onReact }: ReactionPaletteProps) {
  return (
    <div
      className="absolute bottom-full left-1/2 z-40 mb-1 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-[#0E1219]/95 p-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.5)] backdrop-blur"
      data-testid="reaction-palette"
      role="group"
      aria-label="Quick reactions"
    >
      <span className="hidden px-2 text-[9px] font-extrabold uppercase tracking-[0.14em] whitespace-nowrap text-zinc-500 sm:inline">
        Quick reaction
      </span>
      {REACTION_EMOJIS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          className="flex h-10 w-10 flex-none items-center justify-center rounded-full border border-white/[0.07] bg-white/[0.05] text-[19px] leading-none transition-transform hover:scale-110 hover:bg-white/[0.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
          data-testid="reaction-button"
          data-emoji={emoji}
          aria-label={`React ${emoji}`}
          onClick={() => onReact(emoji)}
        >
          <span aria-hidden="true">{emoji}</span>
        </button>
      ))}
      <kbd className="ml-1 hidden rounded-md border border-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-500 md:inline">
        Esc
      </kbd>
    </div>
  );
}

interface ReactionBurstsProps {
  bursts: ReactionBurst[];
}

/** Burst overlay anchored over the sender's tile (or the local preview). */
export function ReactionBursts({ bursts }: ReactionBurstsProps) {
  if (bursts.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-40 overflow-hidden" data-testid="reaction-layer" aria-live="polite">
      {bursts.map((burst) => (
        <div
          key={burst.id}
          className="reaction-burst absolute flex flex-col items-center gap-1.5"
          style={{ left: `${burst.xPct}%`, top: `${burst.yPct}%` }}
          data-testid="reaction-burst"
          data-reaction-id={burst.id}
          data-emoji={burst.emoji}
          data-identity={burst.senderIdentity}
          data-own={burst.own ? 'true' : 'false'}
        >
          <span className="reaction-burst-emoji relative block text-[58px] leading-none drop-shadow-[0_12px_28px_rgba(0,0,0,0.55)] sm:text-[66px]">
            <span aria-hidden="true">{burst.emoji}</span>
            <span className="reaction-spark absolute -left-5 -top-2 text-[16px]" aria-hidden="true">
              ✨
            </span>
            <span className="reaction-spark absolute -right-5 top-3 text-[13px]" aria-hidden="true">
              ✨
            </span>
          </span>
          <span
            className="rounded-full border border-[#A5B4FC]/25 bg-[#0A0D12]/70 px-2.5 py-1 text-[10px] font-bold tracking-[0.05em] whitespace-nowrap text-[#E0E7FF] uppercase"
            data-testid="reaction-caption"
          >
            {burst.senderName} reacted {burst.emoji}
          </span>
        </div>
      ))}
    </div>
  );
}
