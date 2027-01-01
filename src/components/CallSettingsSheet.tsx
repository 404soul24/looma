import type { DeviceOptions } from '@/lib/media-devices';
import { DeviceSelect } from './DeviceSelect';
import { Icon } from './Icon';

interface CallSettingsSheetProps {
  devices: DeviceOptions;
  speakerSelectionSupported: boolean;
  micId: string;
  cameraId: string;
  speakerId: string;
  devicePending: string | null;
  onSelectMic: (deviceId: string) => void;
  onSelectCamera: (deviceId: string) => void;
  onSelectSpeaker: (deviceId: string) => void;
  floatActiveSpeaker: boolean;
  onToggleFloatSpeaker: () => void;
  floatStatus: string;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string; label: string }> = [
  { keys: 'M', label: 'Mute / unmute microphone' },
  { keys: 'V', label: 'Camera on / off' },
  { keys: 'H', label: 'Raise / lower hand' },
  { keys: 'Space', label: 'Hold for push-to-talk' },
  { keys: 'Esc', label: 'Close panels & exit focus' },
];

export function CallSettingsSheet({
  devices,
  speakerSelectionSupported,
  micId,
  cameraId,
  speakerId,
  devicePending,
  onSelectMic,
  onSelectCamera,
  onSelectSpeaker,
  floatActiveSpeaker,
  onToggleFloatSpeaker,
  floatStatus,
  onClose,
}: CallSettingsSheetProps) {
  return (
    <aside
      id="call-settings-panel"
      className="log-scroll flex min-h-0 flex-1 flex-col overflow-y-auto rounded-[18px] border border-white/10 bg-[#12161E]"
      data-testid="settings-panel"
      aria-label="Call settings"
    >
      <header className="flex flex-none items-center gap-2.5 border-b border-white/[0.07] px-4 py-3.5">
        <span className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-[11px] bg-[#6366F1]/20 text-[#A5B4FC]">
          <Icon name="settings" size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[14.5px] font-bold leading-tight tracking-tight text-zinc-100">Call settings</h2>
          <p className="mt-0.5 text-[10px] text-zinc-500">Devices, speaking &amp; shortcuts</p>
        </div>
        <button
          type="button"
          className="flex h-[30px] w-[30px] flex-none items-center justify-center rounded-full border border-white/10 bg-[#12161E] text-zinc-400 transition-colors hover:bg-[#1A2029] hover:text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
          data-testid="settings-close-button"
          aria-label="Close call settings"
          onClick={onClose}
        >
          <Icon name="close" size={15} />
        </button>
      </header>

      <div className="flex flex-col px-4 py-3.5">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-[#A5B4FC]">Devices</span>
          <span className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-zinc-500">
            <Icon name="check" size={11} />
            Changes apply live
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <DeviceSelect
            id="settings-mic"
            label="Microphone"
            icon="mic"
            devices={devices.microphones}
            value={micId}
            placeholder="No microphones found"
            testId="settings-mic-select"
            onChange={onSelectMic}
            disabled={devicePending === 'audioinput'}
          />
          <DeviceSelect
            id="settings-camera"
            label="Camera"
            icon="video"
            devices={devices.cameras}
            value={cameraId}
            placeholder="No cameras found"
            testId="settings-camera-select"
            onChange={onSelectCamera}
            disabled={devicePending === 'videoinput'}
          />
          <DeviceSelect
            id="settings-speaker"
            label="Speaker"
            icon="volume"
            devices={speakerSelectionSupported ? devices.speakers : []}
            value={speakerId}
            placeholder={speakerSelectionSupported ? 'No speakers found' : 'Speaker choice unavailable'}
            testId="settings-speaker-select"
            onChange={onSelectSpeaker}
            disabled={!speakerSelectionSupported || devicePending === 'audiooutput'}
            note={
              speakerSelectionSupported
                ? undefined
                : 'This browser does not let a page choose the audio output.'
            }
          />
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-snug text-zinc-500">
          <span className="mt-px flex-none text-[#A5B4FC]">
            <Icon name="info" size={12} />
          </span>
          <span>Lists refresh as devices come and go. Speaker switching needs browser support.</span>
        </p>

        <div className="my-3 h-px bg-white/[0.07]" />

        <div className="mb-2 text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-[#A5B4FC]">
          Speaking
        </div>
        <div className="flex items-center gap-2.5 rounded-[11px] border border-white/10 bg-[#0D1117] px-2.5 py-2">
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-bold text-zinc-100">Float active speaker</div>
            <div className="mt-0.5 text-[10px] leading-snug text-zinc-500">
              Move whoever is talking into the featured tile in larger rooms.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={floatActiveSpeaker}
            aria-label="Float active speaker"
            data-testid="float-speaker-toggle"
            data-state={floatActiveSpeaker ? 'on' : 'off'}
            onClick={onToggleFloatSpeaker}
            className={
              floatActiveSpeaker
                ? 'relative h-[22px] w-[38px] flex-none rounded-full bg-[#6366F1] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400'
                : 'relative h-[22px] w-[38px] flex-none rounded-full border border-white/15 bg-[#27272A] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400'
            }
          >
            <span
              className={
                floatActiveSpeaker
                  ? 'absolute right-[3px] top-[3px] h-4 w-4 rounded-full bg-white shadow'
                  : 'absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-zinc-400'
              }
            />
          </button>
        </div>
        <p className="mt-1.5 flex items-center gap-1.5 text-[10px] font-semibold text-emerald-200" data-testid="float-speaker-status">
          <span className="h-1.5 w-1.5 flex-none rounded-full bg-[#22C55E]" aria-hidden="true" />
          {floatStatus}
        </p>

        <div className="my-3 h-px bg-white/[0.07]" />

        <div className="mb-1 flex items-center justify-between">
          <span className="text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-[#A5B4FC]">
            Keyboard shortcuts
          </span>
          <span className="text-[9.5px] font-semibold text-zinc-500">Paused while typing</span>
        </div>
        <div className="flex flex-col">
          {SHORTCUTS.map((shortcut) => (
            <div
              key={shortcut.keys}
              className="grid grid-cols-[64px_1fr] items-center gap-2.5 border-t border-white/[0.07] py-1.5 first:border-t-0"
            >
              <kbd className="inline-flex h-[22px] items-center justify-center rounded-md border border-white/10 border-b-white/20 bg-[#0D1117] px-1.5 text-[10px] font-extrabold text-zinc-200">
                {shortcut.keys}
              </kbd>
              <span className="text-[11px] text-zinc-300">{shortcut.label}</span>
            </div>
          ))}
        </div>

        <p className="mt-3 flex items-start gap-1.5 border-t border-white/[0.07] pt-2.5 text-[10px] leading-snug text-zinc-500">
          <span className="mt-px flex-none text-[#A5B4FC]">
            <Icon name="check" size={12} />
          </span>
          <span>Noise suppression has its own switch in the dock. Echo cancellation and auto gain stay on.</span>
        </p>
      </div>
    </aside>
  );
}
