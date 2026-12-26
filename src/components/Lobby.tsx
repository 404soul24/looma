import { useEffect, useRef, useState, type FormEvent } from 'react';
import Image from 'next/image';
import { validateJoinInput, type JoinGrant } from '../shared/protocol';
import { JoinRequestError, requestJoinGrant } from '../lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { BrandMark, Icon } from './Icon';

interface LobbyProps {
  onJoined: (grant: JoinGrant) => void;
  initialRoom?: string;
  initialName?: string;
}

type FieldName = 'room' | 'name';

const STEPS = [
  ['01', 'Open the link'],
  ['02', 'Allow camera + mic'],
  ['03', 'Everyone joins in'],
] as const;

export function Lobby({ onJoined, initialRoom = '', initialName = '' }: LobbyProps) {
  const [room, setRoom] = useState(() => initialRoom.toLowerCase());
  const [name, setName] = useState(() => initialName);
  const [error, setError] = useState<{ message: string; field?: FieldName } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const roomRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // First load prefills from server searchParams props; this covers the
  // post-leave remount, where joining rewrote the URL via replaceState.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    const nameParam = params.get('name');
    if (roomParam) setRoom(roomParam.toLowerCase());
    if (nameParam) setName(nameParam);
    // Mount-only sync from the current URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function focusField(field?: FieldName) {
    if (field === 'room') roomRef.current?.focus();
    else if (field === 'name') nameRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const candidate = { room: room.trim(), name: name.trim() };
    const validation = validateJoinInput(candidate);
    if (!validation.ok) {
      setError({ message: validation.error, field: validation.field });
      focusField(validation.field);
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const grant = await requestJoinGrant(validation.value);
      onJoined(grant);
    } catch (err) {
      const message = err instanceof JoinRequestError ? err.message : 'Something went wrong while joining. Try again.';
      const field = err instanceof JoinRequestError ? err.field : undefined;
      setError({ message, field });
      setSubmitting(false);
      focusField(field);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[#0A0D12] text-zinc-100">
      <header className="flex h-[62px] flex-none items-center gap-4 border-b border-white/10 px-[22px]">
        <div className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <span className="text-[21px] font-bold leading-none tracking-tight">looma</span>
        </div>
        <span className="inline-flex items-center gap-2 rounded-[10px] border border-white/10 bg-[#12161E] px-3 py-[7px] text-xs text-zinc-400">
          Room · <strong className="font-semibold text-zinc-100">{room.trim() || 'looma-demo'}</strong>
          <Icon name="link" size={12} />
        </span>
        <span className="ml-auto hidden text-[11px] text-zinc-500 sm:block">Self-hosted · LiveKit SFU</span>
      </header>

      <main className="grid flex-1 gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_384px]">
        <section
          aria-label="Camera preview placeholder"
          className="relative min-h-[210px] overflow-hidden rounded-[18px] border border-white/10 bg-[linear-gradient(160deg,#3D465E_0%,#1E242F_55%,#12161D_100%)] lg:min-h-0"
        >
          <span className="absolute left-4 top-4 z-10 inline-flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white">
            <span className="h-[7px] w-[7px] rounded-full bg-[#22C55E]" aria-hidden="true" />
            Camera preview
          </span>
          <Image
            src="/lobby-preview-silhouette.jpg"
            alt=""
            aria-hidden="true"
            fill
            sizes="(min-width: 1024px) 55vw, 100vw"
            className="object-cover"
            priority
          />
          <span className="absolute bottom-4 left-4 z-10 rounded-full bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white/60">
            Preview appears once you join
          </span>
        </section>

        <section
          aria-label="Join a room"
          className="flex flex-col rounded-[18px] border border-white/10 bg-[#12161E] p-6"
        >
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A5B4FC]">Ready to join?</p>
          <h1 className="mt-2 text-[30px] font-bold leading-[1.1] tracking-tight">
            One room.
            <br />
            Everyone in.
          </h1>
          <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">
            A small, self-hosted video room for a real conversation — no account, no download.
          </p>

          <div className="mt-4 flex items-center gap-2.5">
            <span className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-full bg-[#6366F1] text-xs font-bold text-white">
              M
            </span>
            <span className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-full border border-dashed border-white/15 text-xs font-bold text-zinc-500">
              +
            </span>
            <span className="text-[11.5px] text-zinc-400">As many people as you invite</span>
          </div>

          <form className="mt-5 flex flex-col gap-3.5" onSubmit={handleSubmit} noValidate>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="room-code" className="text-[11px] font-semibold tracking-wide text-zinc-300">
                Room code
              </label>
              <Input
                ref={roomRef}
                id="room-code"
                name="room"
                data-testid="lobby-room"
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="e.g. looma-demo"
                value={room}
                onChange={(event) => setRoom(event.target.value.toLowerCase())}
                aria-invalid={error?.field === 'room' ? true : undefined}
                aria-describedby={error?.field === 'room' ? 'lobby-error' : 'room-hint'}
              />
              <p className="text-[10.5px] leading-snug text-zinc-500" id="room-hint">
                Lowercase letters, numbers and hyphens.
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="display-name" className="text-[11px] font-semibold tracking-wide text-zinc-300">
                Your name
              </label>
              <Input
                ref={nameRef}
                id="display-name"
                name="name"
                data-testid="lobby-name"
                type="text"
                autoComplete="given-name"
                placeholder="e.g. Maya"
                value={name}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={error?.field === 'name' ? true : undefined}
                aria-describedby={error?.field === 'name' ? 'lobby-error' : undefined}
              />
            </div>

            {error ? (
              <p className="flex items-start gap-2 text-[12px] leading-snug text-red-300" id="lobby-error" role="alert" data-testid="lobby-error">
                <Icon name="alert" size={16} />
                <span>{error.message}</span>
              </p>
            ) : (
              <p className="flex items-start gap-2 text-[12px] leading-snug text-transparent" aria-hidden="true">
                <Icon name="alert" size={16} />
                <span>&nbsp;</span>
              </p>
            )}

            <Button type="submit" size="lg" className="w-full justify-between rounded-[10px]" data-testid="lobby-join" disabled={submitting}>
              <span>{submitting ? 'Opening room…' : 'Join room'}</span>
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20" aria-hidden="true">
                <Icon name="arrowRight" size={18} />
              </span>
            </Button>
          </form>

          <p className="mt-4 flex items-start gap-2 text-[11.5px] leading-relaxed text-zinc-400">
            <span className="mt-px flex flex-none text-[#22C55E]">
              <Icon name="mic" size={14} />
            </span>
            <span>Camera and microphone are requested only once you join.</span>
          </p>

          <div aria-hidden="true" className="h-5" />
          <div className="mt-auto grid grid-cols-3 gap-2.5 border-t border-white/10 pt-4">
            {STEPS.map(([n, label]) => (
              <div key={n} className="flex flex-col gap-1">
                <span className="text-[10px] font-bold tracking-wide text-[#A5B4FC]">{n}</span>
                <span className="text-[10.5px] font-medium leading-snug text-zinc-400">{label}</span>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="flex-none border-t border-white/10 px-5 py-3 text-center text-[11px] text-zinc-500">
        Looma · Powered by LiveKit · Self-hosted video rooms
      </footer>
    </div>
  );
}
