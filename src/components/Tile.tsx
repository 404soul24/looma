import { useEffect, useRef } from 'react';
import type { LocalVideoTrack, RemoteAudioTrack, RemoteVideoTrack } from 'livekit-client';
import { initialsFor } from '../shared/protocol';
import { cn } from '../lib/utils';
import { Icon } from './Icon';

interface VideoTileProps {
  role: 'local' | 'remote';
  name: string;
  identity: string;
  videoTrack?: LocalVideoTrack | RemoteVideoTrack;
  audioTrack?: RemoteAudioTrack;
  micMuted: boolean;
  cameraOff: boolean;
  cameraOffLabel?: string;
  /** Persistent raised-hand badge until the participant lowers their hand. */
  handRaised?: boolean;
  /** True while LiveKit reports this participant as an active speaker. */
  speaking?: boolean;
  /** Smaller type for the picture-in-picture tile and grid cells. */
  compact?: boolean;
  className?: string;
}

/**
 * One participant tile. Owns its own DOM attachment of the LiveKit tracks and
 * detaches them when the track changes or the tile unmounts.
 */
export function VideoTile({
  role,
  name,
  identity,
  videoTrack,
  audioTrack,
  micMuted,
  cameraOff,
  cameraOffLabel = 'Camera off',
  handRaised = false,
  speaking = false,
  compact = false,
  className,
}: VideoTileProps) {
  const isLocal = role === 'local';
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const prefix = isLocal ? 'local' : 'remote';

  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    if (!videoTrack) {
      element.srcObject = null;
      return;
    }
    element.muted = isLocal; // the local preview must never loop audio back
    videoTrack.attach(element);
    void element.play().catch(() => {
      // Autoplay is best-effort; a visible poster/placeholder remains.
    });
    return () => {
      videoTrack.detach(element);
    };
  }, [videoTrack, isLocal]);

  useEffect(() => {
    const element = audioRef.current;
    if (!element || !audioTrack) return;
    element.muted = false;
    element.volume = 1;
    audioTrack.attach(element);
    void element.play().catch((error: unknown) => {
      console.warn('[looma] remote audio play() was blocked:', error);
    });
    return () => {
      audioTrack.detach(element);
    };
  }, [audioTrack]);

  return (
    <article
      style={
        !isLocal && !cameraOff
          ? { backgroundImage: 'url(/video-tile-backdrop.jpg)', backgroundSize: 'cover', backgroundPosition: 'center' }
          : undefined
      }
      className={cn(
        'relative h-full w-full overflow-hidden',
        cameraOff
          ? 'bg-[linear-gradient(160deg,#31363F_0%,#1B1F27_100%)]'
          : isLocal
            ? 'bg-[linear-gradient(160deg,#3B4767_0%,#1C2539_100%)]'
            : 'bg-[linear-gradient(160deg,#3D465E_0%,#1E242F_55%,#12161D_100%)]',
        className,
      )}
      data-testid={`${prefix}-tile`}
      data-name={name}
      data-identity={identity}
      data-camera-off={cameraOff ? 'true' : 'false'}
      data-muted={micMuted ? 'true' : 'false'}
      data-hand-raised={handRaised ? 'true' : 'false'}
      data-speaking={speaking ? 'true' : 'false'}
    >
      <video
        ref={videoRef}
        className={cn(
          'absolute inset-0 h-full w-full object-cover',
          isLocal && '-scale-x-100',
          cameraOff && 'hidden',
        )}
        data-testid={`${prefix}-video`}
        autoPlay
        playsInline
        muted={isLocal}
      />

      {cameraOff && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-center"
          data-testid={`${prefix}-camera-off`}
        >
          <span
            aria-hidden="true"
            className={cn(
              'font-bold leading-none tracking-tight text-zinc-100',
              compact ? 'text-5xl' : 'text-[104px] lg:text-[126px]',
            )}
          >
            {initialsFor(name)}
          </span>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#12161E] font-bold text-zinc-100',
              compact ? 'px-2.5 py-1 text-[10px]' : 'px-3.5 py-2 text-xs',
            )}
          >
            <Icon name="videoOff" size={compact ? 11 : 14} />
            {cameraOffLabel}
          </span>
          {!compact && (
            <span className="text-[9.5px] font-bold uppercase tracking-[0.13em] text-zinc-400">
              {name} · {isLocal ? 'Self preview' : 'Remote participant'}
            </span>
          )}
        </div>
      )}

      {!isLocal && (
        <audio
          ref={audioRef}
          className="hidden"
          data-testid="remote-audio"
          data-live={audioTrack ? 'true' : 'false'}
          autoPlay
          playsInline
        />
      )}

      {speaking && (
        <span
          aria-hidden="true"
          className="speaking-ring pointer-events-none absolute inset-0 z-[5] rounded-[inherit]"
          data-testid={`${prefix}-speaking-ring`}
        />
      )}

      <div
        className={cn(
          'absolute bottom-3 left-3 z-10 inline-flex items-center gap-2 rounded-full bg-black/70 font-semibold text-white backdrop-blur-sm',
          compact ? 'px-2.5 py-1 text-[10px]' : 'px-3 py-1.5 text-[12.5px]',
          speaking && 'ring-1 ring-[#A5B4FC]/60',
        )}
        data-speaking={speaking ? 'true' : 'false'}
      >
        {speaking ? (
          <span className="speaking-bars flex h-3 items-end gap-[2px]" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        ) : (
          <span className="h-1.5 w-1.5 flex-none rounded-full bg-[#22C55E]" aria-hidden="true" />
        )}
        <span className="tile-name">{isLocal ? `${name} (you)` : name}</span>
        <span
          className={cn(
            'font-bold uppercase tracking-[0.1em]',
            speaking ? 'text-[#C7D2FE]' : 'text-white/50',
            compact ? 'hidden text-[8px]' : 'text-[9.5px]',
          )}
        >
          {speaking ? 'Speaking' : isLocal ? 'Mirrored' : 'Remote'}
        </span>
      </div>

      {micMuted && (
        <span
          className={cn(
            'absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-[#E5484D] font-bold text-white shadow-lg',
            compact ? 'px-2 py-1 text-[9px]' : 'px-2.5 py-1.5 text-[11px]',
          )}
          data-testid={isLocal ? 'local-mute-badge' : 'remote-mute-badge'}
          title={`${isLocal ? 'Your' : `${name}'s`} microphone is muted`}
        >
          <Icon name="micOff" size={compact ? 11 : 13} />
          Muted
        </span>
      )}

      {handRaised && (
        <span
          className={cn(
            'absolute z-10 inline-flex items-center gap-1.5 rounded-full bg-[#FBBF24] font-bold text-[#231703] shadow-[0_8px_22px_rgba(0,0,0,0.4)] ring-1 ring-white/30',
            compact ? 'left-2 top-2 px-2 py-1 text-[9px]' : 'left-3 top-3 px-2.5 py-1.5 text-[11px]',
          )}
          data-testid={isLocal ? 'local-hand-badge' : 'remote-hand-badge'}
          title={`${isLocal ? 'Your' : `${name}'s`} hand is raised`}
        >
          <Icon name="hand" size={compact ? 11 : 13} />
          Hand raised
        </span>
      )}
    </article>
  );
}

interface ScreenTileProps {
  role: 'local' | 'remote';
  name: string;
  identity: string;
  videoTrack?: LocalVideoTrack | RemoteVideoTrack;
  className?: string;
  focused?: boolean;
  onToggleFocus?: () => void;
  compact?: boolean;
}

/**
 * One screen-share tile. Unlike a camera tile it is never mirrored (even for
 * the local sharer) and the video letterboxes with object-contain so the
 * shared content is shown in full, never cropped.
 */
export function ScreenTile({
  role,
  name,
  identity,
  videoTrack,
  className,
  focused = false,
  onToggleFocus,
  compact = false,
}: ScreenTileProps) {
  const isLocal = role === 'local';
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    if (!videoTrack) {
      element.srcObject = null;
      return;
    }
    element.muted = isLocal;
    videoTrack.attach(element);
    void element.play().catch(() => {
      // Autoplay is best-effort.
    });
    return () => {
      videoTrack.detach(element);
    };
  }, [videoTrack, isLocal]);

  return (
    <article
      className={cn('group relative h-full w-full overflow-hidden bg-black', className)}
      data-testid={`${isLocal ? 'local' : 'remote'}-screen-tile`}
      data-name={name}
      data-identity={identity}
      data-focused={focused ? 'true' : 'false'}
      aria-label={`${name} sharing screen`}
      onDoubleClick={() => onToggleFocus?.()}
    >
      <video
        ref={videoRef}
        className="absolute inset-0 h-full w-full object-contain"
        data-testid={`${isLocal ? 'local' : 'remote'}-screen-video`}
        autoPlay
        playsInline
        muted={isLocal}
      />

      {onToggleFocus && (
      <div className="absolute right-3 top-3 z-20 flex items-center gap-2">
        {focused && (
          <span
            className="inline-flex items-center rounded-full bg-[#6366F1] px-2 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-white shadow-lg"
            data-testid="screen-focused-badge"
          >
            Focused
          </span>
        )}
        <button
          type="button"
          className={cn(
            'inline-flex items-center rounded-full border border-white/20 bg-black/75 font-semibold text-white shadow-lg backdrop-blur-sm transition hover:bg-black/90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
            compact ? 'px-2.5 py-1 text-[10px]' : 'px-3 py-1.5 text-[11px]',
            focused ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
          )}
          data-testid="screen-focus-button"
          aria-label={focused ? `Exit focus, ${name}'s screen` : `Focus ${name}'s screen`}
          aria-pressed={focused}
          onClick={(event) => {
            event.stopPropagation();
            onToggleFocus?.();
          }}
        >
          {focused ? 'Exit focus' : compact ? 'Focus' : 'Focus screen'}
        </button>
      </div>
      )}

      <div
        className={cn(
          'absolute bottom-3 left-3 z-10 inline-flex items-center gap-2 rounded-full bg-black/70 font-semibold text-white backdrop-blur-sm',
          compact ? 'bottom-2 left-2 py-1 pl-2 pr-1 text-[10px]' : 'py-1.5 pl-3 pr-1.5',
        )}
      >
        <span className="h-1.5 w-1.5 flex-none rounded-full bg-[#22C55E]" aria-hidden="true" />
        <span className="tile-name">{isLocal ? `${name} (you)` : name}</span>
        {!compact && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#6366F1] px-2 py-0.5 text-[10.5px] font-bold text-white">
            <Icon name="screenShare" size={11} />
            Sharing screen
          </span>
        )}
      </div>
    </article>
  );
}
