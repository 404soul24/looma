import { Button } from './ui/button';
import { Icon } from './Icon';

export type ControlsState = 'starting' | 'ready' | 'unavailable';

interface ControlsProps {
  state: ControlsState;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  micPending: boolean;
  cameraPending: boolean;
  screenPending: boolean;
  leaving: boolean;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  onLeave: () => void;
}

function ControlLabel({ full, short }: { full: string; short: string }) {
  return (
    <>
      <span className="hidden min-[480px]:inline">{full}</span>
      <span className="min-[480px]:hidden">{short}</span>
    </>
  );
}

export function Controls({
  state,
  micEnabled,
  cameraEnabled,
  screenSharing,
  micPending,
  cameraPending,
  screenPending,
  leaving,
  onToggleMic,
  onToggleCamera,
  onToggleScreenShare,
  onLeave,
}: ControlsProps) {
  const ready = state === 'ready';
  const micLabel =
    state === 'starting'
      ? 'Starting microphone'
      : state === 'unavailable'
        ? 'Microphone unavailable'
        : micEnabled
          ? 'Mute microphone'
          : 'Unmute microphone';
  const cameraLabel =
    state === 'starting'
      ? 'Starting camera'
      : state === 'unavailable'
        ? 'Camera unavailable'
        : cameraEnabled
          ? 'Turn camera off'
          : 'Turn camera on';
  const screenLabel =
    state === 'starting' || (screenPending && !screenSharing)
      ? 'Starting screen share'
      : state === 'unavailable'
        ? 'Screen share unavailable'
        : screenSharing
          ? 'Stop sharing'
          : 'Share screen';
  const micIcon = state === 'unavailable' || (ready && !micEnabled) ? 'micOff' : 'mic';
  const cameraIcon = state === 'unavailable' || (ready && !cameraEnabled) ? 'videoOff' : 'video';

  return (
    <footer className="flex flex-none justify-center px-3 pb-4 pt-1 lg:pb-5" aria-label="Call controls">
      <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#12161E]/95 p-1.5 shadow-[0_16px_36px_rgba(0,0,0,0.35)] backdrop-blur">
        <Button
          variant={ready && !micEnabled ? 'off' : 'ghost'}
          size="pill"
          data-testid="mute-button"
          data-state={ready ? (micEnabled ? 'on' : 'off') : state}
          aria-pressed={ready ? !micEnabled : undefined}
          aria-label={micLabel}
          onClick={onToggleMic}
          disabled={!ready || micPending || leaving}
        >
          <Icon name={micIcon} size={17} />
          <ControlLabel full={micLabel} short={micEnabled ? 'Mute mic' : 'Unmute mic'} />
        </Button>

        <Button
          variant={ready && !cameraEnabled ? 'off' : 'ghost'}
          size="pill"
          data-testid="camera-button"
          data-state={ready ? (cameraEnabled ? 'on' : 'off') : state}
          aria-pressed={ready ? !cameraEnabled : undefined}
          aria-label={cameraLabel}
          onClick={onToggleCamera}
          disabled={!ready || cameraPending || leaving}
        >
          <Icon name={cameraIcon} size={17} />
          <ControlLabel full={cameraLabel} short={cameraEnabled ? 'Camera off' : 'Camera on'} />
        </Button>

        <Button
          variant={ready && screenSharing ? 'default' : 'ghost'}
          size="pill"
          data-testid="share-button"
          data-state={ready ? (screenSharing ? 'on' : 'off') : state}
          aria-pressed={ready ? screenSharing : undefined}
          aria-label={screenLabel}
          onClick={onToggleScreenShare}
          disabled={!ready || screenPending || leaving}
        >
          <Icon name="screenShare" size={17} />
          <ControlLabel
            full={screenLabel}
            short={screenSharing ? 'Stop sharing' : screenPending ? 'Starting…' : 'Share screen'}
          />
        </Button>

        <span className="mx-1 h-5 w-px bg-white/10" aria-hidden="true" />

        <Button
          variant="danger"
          size="pill"
          data-testid="leave-button"
          aria-label="Leave room"
          onClick={onLeave}
          disabled={leaving}
        >
          <Icon name="leave" size={17} />
          <ControlLabel full={leaving ? 'Leaving…' : 'Leave room'} short="Leave" />
        </Button>
      </div>
    </footer>
  );
}
