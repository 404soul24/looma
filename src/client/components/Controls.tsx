import { Icon } from './Icon';

interface ControlsProps {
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
  micEnabled,
  cameraEnabled,
  micPending,
  cameraPending,
  leaving,
  onToggleMic,
  onToggleCamera,
  onLeave,
}: ControlsProps) {
  const micLabel = micEnabled ? 'Mute microphone' : 'Unmute microphone';
  const cameraLabel = cameraEnabled ? 'Turn camera off' : 'Turn camera on';

  return (
    <footer className="controls" aria-label="Call controls">
      <div className="controls-inner">
        <button
          type="button"
          className={`control${micEnabled ? '' : ' is-off'}`}
          data-testid="mute-button"
          data-state={micEnabled ? 'on' : 'off'}
          aria-pressed={!micEnabled}
          aria-label={micLabel}
          onClick={onToggleMic}
          disabled={micPending || leaving}
        >
          <span className="control-icon">
            <Icon name={micEnabled ? 'mic' : 'micOff'} size={24} />
          </span>
          <span className="control-label">{micLabel}</span>
        </button>

        <button
          type="button"
          className={`control${cameraEnabled ? '' : ' is-off'}`}
          data-testid="camera-button"
          data-state={cameraEnabled ? 'on' : 'off'}
          aria-pressed={!cameraEnabled}
          aria-label={cameraLabel}
          onClick={onToggleCamera}
          disabled={cameraPending || leaving}
        >
          <span className="control-icon">
            <Icon name={cameraEnabled ? 'video' : 'videoOff'} size={24} />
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
