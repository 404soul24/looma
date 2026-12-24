import { Icon } from './Icon';

export type ControlsState = 'starting' | 'ready' | 'unavailable';

interface ControlsProps {
  state: ControlsState;
  micEnabled: boolean;
  cameraEnabled: boolean;
  micPending: boolean;
  cameraPending: boolean;
  leaving: boolean;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onLeave: () => void;
}

export function Controls({
  state,
  micEnabled,
  cameraEnabled,
  micPending,
  cameraPending,
  leaving,
  onToggleMic,
  onToggleCamera,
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
  const micIcon = state === 'unavailable' || (ready && !micEnabled) ? 'micOff' : 'mic';
  const cameraIcon = state === 'unavailable' || (ready && !cameraEnabled) ? 'videoOff' : 'video';

  return (
    <footer className="controls" aria-label="Call controls">
      <div className="controls-inner">
        <button
          type="button"
          className={`control${ready && !micEnabled ? ' is-off' : ''}`}
          data-testid="mute-button"
          data-state={ready ? (micEnabled ? 'on' : 'off') : state}
          aria-pressed={ready ? !micEnabled : undefined}
          aria-label={micLabel}
          onClick={onToggleMic}
          disabled={!ready || micPending || leaving}
        >
          <span className="control-icon">
            <Icon name={micIcon} size={24} />
          </span>
          <span className="control-label">{micLabel}</span>
        </button>

        <button
          type="button"
          className={`control${ready && !cameraEnabled ? ' is-off' : ''}`}
          data-testid="camera-button"
          data-state={ready ? (cameraEnabled ? 'on' : 'off') : state}
          aria-pressed={ready ? !cameraEnabled : undefined}
          aria-label={cameraLabel}
          onClick={onToggleCamera}
          disabled={!ready || cameraPending || leaving}
        >
          <span className="control-icon">
            <Icon name={cameraIcon} size={24} />
          </span>
          <span className="control-label">{cameraLabel}</span>
        </button>

        <span className="controls-rule" aria-hidden="true" />

        <button
          type="button"
          className="control control--leave"
          data-testid="leave-button"
          aria-label="Leave room"
          onClick={onLeave}
          disabled={leaving}
        >
          <span className="control-icon">
            <Icon name="leave" size={24} />
          </span>
          <span className="control-label">{leaving ? 'Leaving…' : 'Leave room'}</span>
        </button>
      </div>
    </footer>
  );
}
