'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Image from 'next/image';
import { validateJoinInput, type JoinGrant } from '../shared/protocol';
import { JoinRequestError, requestJoinGrant } from '../lib/api';
import { readCallPreferences, type DeviceSelection } from '../lib/media-preferences';
import { useHaircheck } from '../lib/use-haircheck';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { DeviceSelect } from './DeviceSelect';
import { BrandMark, Icon } from './Icon';

interface LobbyProps {
  onJoined: (grant: JoinGrant, selection: DeviceSelection) => void;
  initialRoom?: string;
  initialName?: string;
  initialSelection?: DeviceSelection;
  onSelectionChange?: (selection: DeviceSelection) => void;
}

type FieldName = 'room' | 'name';

const STEPS = [
  ['01', 'Open the link'],
  ['02', 'Check devices'],
  ['03', 'Everyone joins in'],
] as const;

const METER_BARS = 24;

function permissionPill(micStatus: string, cameraStatus: string): { label: string; tone: 'ok' | 'wait' | 'bad' } {
  if (micStatus === 'ready' && cameraStatus === 'ready') return { label: 'Permission granted', tone: 'ok' };
  if (micStatus === 'requesting' || cameraStatus === 'requesting') return { label: 'Checking devices…', tone: 'wait' };
  if (micStatus === 'denied' || cameraStatus === 'denied') return { label: 'Permission blocked', tone: 'bad' };
  if (micStatus === 'missing' || cameraStatus === 'missing') return { label: 'Devices missing', tone: 'bad' };
  return { label: 'Devices need attention', tone: 'bad' };
}

function microphoneStatusLabel(status: string, level: number): string {
  if (status === 'ready') return level > 0.04 ? 'Picking you up' : 'Listening';
  if (status === 'requesting') return 'Checking…';
  if (status === 'denied') return 'Mic blocked';
  if (status === 'missing') return 'No mic';
  if (status === 'busy') return 'Mic busy';
  return 'Mic issue';
}

export function Lobby({
  onJoined,
  initialRoom = '',
  initialName = '',
  initialSelection = {},
  onSelectionChange,
}: LobbyProps) {
  const [room, setRoom] = useState(() => initialRoom.toLowerCase());
  const [name, setName] = useState(() => initialName);
  const [error, setError] = useState<{ message: string; field?: FieldName } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const roomRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const noiseRef = useRef<boolean | null>(null);
  if (noiseRef.current === null) noiseRef.current = readCallPreferences().noiseSuppression;

  const haircheck = useHaircheck(initialSelection, noiseRef.current, onSelectionChange);
  const {
    devices,
    speakerSelectionSupported,
    selection,
    selectMic,
    selectCamera,
    selectSpeaker,
    mic,
    camera,
    previewStream,
    micLevel,
    retry,
    releasePreview,
  } = haircheck;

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

  useEffect(() => {
    const element = previewRef.current;
    if (!element) return;
    if (!previewStream) {
      element.srcObject = null;
      return;
    }
    element.srcObject = previewStream;
    void element.play().catch(() => undefined);
    return () => {
      if (element.srcObject === previewStream) element.srcObject = null;
    };
  }, [previewStream]);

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
      // Preview tracks must be released before the room opens its own.
      releasePreview();
      onJoined(grant, selection);
    } catch (err) {
      const message = err instanceof JoinRequestError ? err.message : 'Something went wrong while joining. Try again.';
      const field = err instanceof JoinRequestError ? err.field : undefined;
      setError({ message, field });
      setSubmitting(false);
      focusField(field);
    }
  }

  const permission = permissionPill(mic.status, camera.status);
  const activeBars = Math.round(micLevel * METER_BARS);
  const micReady = mic.status === 'ready';
  const cameraReady = camera.status === 'ready';
  const showRetry =
    mic.status === 'denied' ||
    mic.status === 'missing' ||
    mic.status === 'busy' ||
    mic.status === 'error' ||
    camera.status === 'denied' ||
    camera.status === 'missing' ||
    camera.status === 'busy' ||
    camera.status === 'error';
  const displayName = name.trim() || 'You';
  const roomLabel = room.trim() || 'looma-demo';
  const cameraLabel =
    camera.status === 'ready'
      ? 'Camera on'
      : camera.status === 'requesting'
        ? 'Starting camera…'
        : camera.status === 'denied'
          ? 'Camera blocked'
          : camera.status === 'missing'
            ? 'No camera'
            : 'Camera off';
  const previewMessage = camera.message
    ? camera.message
    : cameraReady
      ? "You're centered and well lit — looks good."
      : camera.status === 'requesting'
        ? 'Checking your camera…'
        : 'Camera preview appears here when available.';
  const micMessage =
    mic.message ??
    (micReady
      ? 'Speak a few words — the bars move as your voice comes in.'
      : mic.status === 'requesting'
        ? 'Listening for permission to use your microphone.'
        : 'Microphone preview appears here when available.');

  return (
    <div className="flex min-h-dvh flex-col bg-[#0A0D12] text-zinc-100">
      <header className="flex h-[62px] flex-none items-center gap-4 border-b border-white/10 px-[22px]">
        <div className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <span className="text-[21px] font-bold leading-none tracking-tight">looma</span>
        </div>
        <span className="inline-flex items-center gap-2 rounded-[10px] border border-white/10 bg-[#12161E] px-3 py-[7px] text-xs text-zinc-400">
          Room · <strong className="font-semibold text-zinc-100">{roomLabel}</strong>
          <Icon name="link" size={12} />
        </span>
        <span className="ml-auto hidden text-[11px] text-zinc-500 sm:block">Self-hosted · LiveKit SFU</span>
      </header>

      <main className="grid flex-1 gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_384px]">
        <section
          aria-label="Camera preview"
          className="relative min-h-[260px] overflow-hidden rounded-[18px] border border-white/10 bg-[linear-gradient(160deg,#3D465E_0%,#1E242F_55%,#12161D_100%)] lg:min-h-0"
        >
          {!previewStream && (
            <Image
              src="/lobby-preview-silhouette.jpg"
              alt=""
              aria-hidden="true"
              fill
              sizes="(min-width: 1024px) 55vw, 100vw"
              className="object-cover"
              priority
            />
          )}
          <video
            ref={previewRef}
            data-testid="lobby-preview-video"
            data-live={cameraReady && previewStream ? 'true' : 'false'}
            className={`absolute inset-0 h-full w-full -scale-x-100 object-cover ${cameraReady && previewStream ? '' : 'hidden'}`}
            autoPlay
            playsInline
            muted
          />

          <span className="absolute left-4 top-4 z-10 inline-flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur">
            <span
              className={`h-[7px] w-[7px] rounded-full ${cameraReady ? 'bg-[#22C55E]' : camera.status === 'requesting' ? 'bg-[#FBBF24]' : 'bg-zinc-500'}`}
              aria-hidden="true"
            />
            Camera preview
            <span
              className={`rounded-full px-1.5 py-0.5 text-[8.5px] font-extrabold tracking-[0.1em] ${
                cameraReady ? 'bg-[#22C55E]/20 text-emerald-200' : 'bg-white/10 text-zinc-300'
              }`}
            >
              {cameraReady ? 'LIVE' : camera.status === 'requesting' ? 'STARTING' : 'OFF'}
            </span>
          </span>
          <span className="absolute right-4 top-4 z-10 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-[10.5px] font-semibold text-zinc-100 backdrop-blur">
            <Icon name="waveform" size={13} className="text-[#A5B4FC]" />
            Haircheck before you join
          </span>

          <div className="pointer-events-none absolute inset-x-4 bottom-[64px] z-10 flex justify-center">
            <div
              className={`max-w-[440px] rounded-[12px] border px-3.5 py-2 text-center text-[11.5px] font-medium leading-snug backdrop-blur ${
                camera.message || cameraReady
                  ? 'border-white/10 bg-black/55 text-zinc-200'
                  : 'border-white/10 bg-black/45 text-zinc-300'
              }`}
              data-testid="lobby-preview-message"
              role="status"
            >
              {previewMessage}
            </div>
          </div>

          <span className="absolute bottom-4 left-4 z-10 inline-flex items-center gap-2 rounded-full bg-black/65 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur">
            <span className="h-[7px] w-[7px] rounded-full bg-[#22C55E]" aria-hidden="true" />
            {displayName}
            {cameraReady && <span className="text-white/45">Mirrored</span>}
          </span>
          <span
            className="absolute bottom-4 right-4 z-10 inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur"
            data-testid="lobby-camera-state"
            data-state={camera.status}
          >
            <Icon name={cameraReady ? 'video' : 'videoOff'} size={14} />
            {cameraLabel}
          </span>
        </section>

        <section
          aria-label="Join a room"
          className="flex flex-col rounded-[18px] border border-white/10 bg-[#12161E] p-5"
        >
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A5B4FC]">Ready to join?</p>
          <h1 className="mt-1.5 text-[28px] font-bold leading-[1.08] tracking-tight">
            Check how you
            <br />
            look and sound.
          </h1>
          <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-400">
            Pick your devices and test your mic before stepping into{' '}
            <strong className="font-semibold text-zinc-100">{roomLabel}</strong>.
          </p>

          <form className="mt-3.5 flex flex-col gap-2.5" onSubmit={handleSubmit} noValidate>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor="room-code" className="text-[10.5px] font-semibold tracking-wide text-zinc-300">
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
                  className="h-[42px] px-3 text-[13.5px]"
                  aria-invalid={error?.field === 'room' ? true : undefined}
                  aria-describedby={error?.field === 'room' ? 'lobby-error' : 'room-hint'}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor="display-name" className="text-[10.5px] font-semibold tracking-wide text-zinc-300">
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
                  className="h-[42px] px-3 text-[13.5px]"
                  aria-invalid={error?.field === 'name' ? true : undefined}
                  aria-describedby={error?.field === 'name' ? 'lobby-error' : undefined}
                />
              </div>
            </div>
            <span id="room-hint" className="sr-only">
              Lowercase letters, numbers and hyphens.
            </span>

            {error ? (
              <p
                className="flex items-start gap-2 text-[12px] leading-snug text-red-300"
                id="lobby-error"
                role="alert"
                data-testid="lobby-error"
              >
                <Icon name="alert" size={16} />
                <span>{error.message}</span>
              </p>
            ) : (
              <p className="flex items-start gap-2 text-[12px] leading-snug text-transparent" aria-hidden="true">
                <Icon name="alert" size={16} />
                <span>&nbsp;</span>
              </p>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-[#A5B4FC]">
                Camera &amp; microphone
              </span>
              <span
                className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${
                  permission.tone === 'ok'
                    ? 'text-zinc-400'
                    : permission.tone === 'wait'
                      ? 'text-amber-200'
                      : 'text-red-300'
                }`}
                data-testid="lobby-permission-status"
                data-state={permission.tone}
                role="status"
                aria-live="polite"
              >
                <span
                  className={`h-1.5 w-1.5 flex-none rounded-full ${
                    permission.tone === 'ok'
                      ? 'bg-[#22C55E]'
                      : permission.tone === 'wait'
                        ? 'bg-[#FBBF24]'
                        : 'bg-[#E5484D]'
                  }`}
                  aria-hidden="true"
                />
                {permission.label}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              <DeviceSelect
                id="lobby-mic"
                label="Microphone"
                icon="mic"
                devices={devices.microphones}
                value={selection.microphoneId ?? ''}
                placeholder={mic.status === 'requesting' ? 'Looking for microphones…' : 'No microphones found'}
                testId="lobby-mic-select"
                onChange={selectMic}
              />

              <div
                className="rounded-[12px] border border-white/10 bg-[#0D1117] px-3 py-2"
                data-testid="lobby-mic-meter"
                data-level={micLevel.toFixed(2)}
                data-mic-ready={micReady ? 'true' : 'false'}
                data-mic-status={mic.status}
                role="meter"
                aria-label="Microphone level"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(micLevel * 100)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-zinc-300">
                    <Icon name="waveform" size={13} className="text-[#A5B4FC]" />
                    Mic level
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${
                      micReady
                        ? micLevel > 0.04
                          ? 'text-emerald-300'
                          : 'text-zinc-400'
                        : mic.status === 'requesting'
                          ? 'text-amber-200'
                          : 'text-red-300'
                    }`}
                    data-testid="lobby-mic-status"
                  >
                    <span
                      className={`h-1.5 w-1.5 flex-none rounded-full ${
                        micReady
                          ? micLevel > 0.04
                            ? 'bg-[#22C55E]'
                            : 'bg-zinc-500'
                          : mic.status === 'requesting'
                            ? 'bg-[#FBBF24]'
                            : 'bg-[#E5484D]'
                      }`}
                      aria-hidden="true"
                    />
                    {microphoneStatusLabel(mic.status, micLevel)}
                  </span>
                </div>
                <div className="mt-2 flex h-[20px] items-center gap-[3px]" aria-hidden="true">
                  {Array.from({ length: METER_BARS }, (_, index) => {
                    const active = index < activeBars;
                    const color = index < 14 ? '#22C55E' : index < 19 ? '#FBBF24' : '#E5484D';
                    return (
                      <span
                        key={index}
                        data-bar={index}
                        data-active={active ? 'true' : 'false'}
                        className="h-[16px] w-[4px] rounded-full transition-colors duration-75"
                        style={{ backgroundColor: active ? color : 'rgba(255,255,255,0.08)' }}
                      />
                    );
                  })}
                </div>
                <p
                  className={`mt-1.5 text-[10px] leading-snug ${mic.message ? 'text-red-300' : 'text-zinc-500'}`}
                  data-testid="lobby-mic-message"
                >
                  {micMessage}
                </p>
              </div>

              <DeviceSelect
                id="lobby-camera"
                label="Camera"
                icon="video"
                devices={devices.cameras}
                value={selection.cameraId ?? ''}
                placeholder={camera.status === 'requesting' ? 'Looking for cameras…' : 'No cameras found'}
                testId="lobby-camera-select"
                onChange={selectCamera}
              />

              <DeviceSelect
                id="lobby-speaker"
                label="Speaker"
                icon="volume"
                devices={speakerSelectionSupported ? devices.speakers : []}
                value={selection.speakerId ?? ''}
                placeholder={
                  speakerSelectionSupported
                    ? mic.status === 'requesting' && devices.speakers.length === 0
                      ? 'Looking for speakers…'
                      : 'No speakers found'
                    : 'Speaker choice unavailable'
                }
                testId="lobby-speaker-select"
                onChange={selectSpeaker}
                disabled={!speakerSelectionSupported}
                note={
                  speakerSelectionSupported
                    ? undefined
                    : 'This browser does not let a page choose the audio output.'
                }
              />
            </div>

            {showRetry && (
              <button
                type="button"
                className="self-start rounded-md text-[11px] font-semibold text-[#A5B4FC] underline decoration-[#A5B4FC]/40 underline-offset-2 hover:text-indigo-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
                data-testid="lobby-retry"
                onClick={retry}
              >
                Try microphone and camera again
              </button>
            )}

            <Button
              type="submit"
              size="lg"
              className="h-[48px] w-full justify-between rounded-[10px]"
              data-testid="lobby-join"
              disabled={submitting}
            >
              <span>{submitting ? 'Opening room…' : 'Join room'}</span>
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20" aria-hidden="true">
                <Icon name="arrowRight" size={17} />
              </span>
            </Button>
          </form>

          <p className="mt-3 flex items-start gap-2 text-[11px] leading-snug text-zinc-400">
            <span className="mt-px flex flex-none text-[#22C55E]">
              <Icon name="check" size={13} />
            </span>
            <span>Preview stays on this device. Your camera and mic are released when you join and handed to the call.</span>
          </p>

          <div className="mt-auto grid grid-cols-3 gap-2.5 border-t border-white/10 pt-3">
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
