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
  socialReady: boolean;
  chatOpen: boolean;
  unreadCount: number;
  reactionPickerOpen: boolean;
  handRaised: boolean;
  settingsOpen: boolean;
  noiseSuppression: boolean;
  noisePending: boolean;
  pushToTalkActive: boolean;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  onToggleChat: () => void;
  onToggleReactions: () => void;
  onToggleHand: () => void;
  onToggleNoise: () => void;
  onToggleSettings: () => void;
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
  socialReady,
  chatOpen,
  unreadCount,
  reactionPickerOpen,
  handRaised,
  settingsOpen,
  noiseSuppression,
  noisePending,
  pushToTalkActive,
  onToggleMic,
  onToggleCamera,
  onToggleScreenShare,
  onToggleChat,
  onToggleReactions,
  onToggleHand,
  onToggleNoise,
  onToggleSettings,
  onLeave,
}: ControlsProps) {
  const ready = state === 'ready';
  const micLabel =
    state === 'starting'
      ? 'Starting microphone'
      : state === 'unavailable'
        ? 'Microphone unavailable'
        : pushToTalkActive
          ? 'Talking — release Space to mute'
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
  const socialDisabled = !socialReady || leaving;
  const chatLabel = chatOpen
    ? 'Close chat'
    : unreadCount > 0
      ? `Open chat, ${unreadCount} unread`
      : 'Open chat';
  const handLabel = handRaised ? 'Lower hand' : 'Raise hand';
  const noiseLabel = noiseSuppression ? 'Turn noise suppression off' : 'Turn noise suppression on';

  return (
    <footer className="flex flex-none justify-center px-3 pb-4 pt-1 lg:pb-5" aria-label="Call controls">
      <div className="flex max-w-full flex-wrap items-center justify-center gap-1 rounded-[26px] border border-white/10 bg-[#12161E]/95 p-1.5 shadow-[0_16px_36px_rgba(0,0,0,0.35)] backdrop-blur">
        <Button
          variant={ready && !micEnabled ? 'off' : 'ghost'}
          size="pill"
          className={
            pushToTalkActive
              ? 'dock-kbd border border-[#22C55E]/55 bg-[#22C55E]/15 text-emerald-100 hover:bg-[#22C55E]/25'
              : 'dock-kbd'
          }
          data-key={pushToTalkActive ? 'Space' : 'M'}
          data-testid="mute-button"
          data-state={ready ? (pushToTalkActive ? 'talking' : micEnabled ? 'on' : 'off') : state}
          data-ptt={pushToTalkActive ? 'active' : 'idle'}
          aria-pressed={ready ? !micEnabled : undefined}
          aria-label={micLabel}
          onClick={onToggleMic}
          disabled={!ready || micPending || leaving}
        >
          <Icon name={micIcon} size={17} />
          <ControlLabel
            full={pushToTalkActive ? 'Talking' : micLabel}
            short={micEnabled || pushToTalkActive ? 'Mute mic' : 'Unmute mic'}
          />
        </Button>

        <Button
          variant={ready && !cameraEnabled ? 'off' : 'ghost'}
          size="pill"
          className="dock-kbd"
          data-key="V"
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
          variant={chatOpen ? 'default' : 'ghost'}
          size="pill"
          className="relative"
          data-testid="chat-toggle-button"
          data-state={chatOpen ? 'open' : 'closed'}
          aria-pressed={chatOpen}
          aria-expanded={chatOpen}
          aria-controls="room-chat-drawer"
          aria-label={chatLabel}
          onClick={onToggleChat}
          disabled={socialDisabled}
        >
          <Icon name="chat" size={17} />
          <ControlLabel full="Chat" short="Chat" />
          {unreadCount > 0 && !chatOpen && (
            <span
              className="absolute -right-0.5 -top-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-[#0A0D12] bg-[#FBBF24] px-1 text-[10px] leading-none font-extrabold text-[#231703]"
              data-testid="chat-unread-badge"
              aria-hidden="true"
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </Button>

        <Button
          variant={reactionPickerOpen ? 'default' : 'ghost'}
          size="pill"
          data-testid="react-button"
          data-state={reactionPickerOpen ? 'open' : 'closed'}
          aria-pressed={reactionPickerOpen}
          aria-expanded={reactionPickerOpen}
          aria-label={reactionPickerOpen ? 'Close quick reactions' : 'Quick reactions'}
          onClick={onToggleReactions}
          disabled={socialDisabled}
        >
          <Icon name="smilePlus" size={17} />
          <ControlLabel full="React" short="React" />
        </Button>

        <Button
          variant="ghost"
          size="pill"
          className={
            handRaised
              ? 'dock-kbd border border-[#FBBF24]/45 bg-[#FBBF24]/15 text-[#FDE68A] hover:bg-[#FBBF24]/25'
              : 'dock-kbd'
          }
          data-key="H"
          data-testid="hand-button"
          data-state={handRaised ? 'raised' : 'idle'}
          aria-pressed={handRaised}
          aria-label={handLabel}
          onClick={onToggleHand}
          disabled={socialDisabled}
        >
          <Icon name="hand" size={17} />
          <ControlLabel full={handLabel} short={handRaised ? 'Lower' : 'Raise'} />
        </Button>

        <span className="mx-1 h-5 w-px bg-white/10" aria-hidden="true" />

        <Button
          variant="ghost"
          size="pill"
          className={
            noiseSuppression
              ? 'border border-[#22C55E]/40 bg-[#22C55E]/10 text-emerald-100 hover:bg-[#22C55E]/20'
              : 'border border-white/10 text-zinc-300'
          }
          data-testid="noise-toggle-button"
          data-state={noiseSuppression ? 'on' : 'off'}
          aria-pressed={noiseSuppression}
          aria-label={noiseLabel}
          title={
            noiseSuppression
              ? 'Noise suppression on — echo cancellation and auto gain stay on'
              : 'Noise suppression off — echo cancellation and auto gain stay on'
          }
          onClick={onToggleNoise}
          disabled={!ready || noisePending || leaving}
        >
          <Icon name="waveform" size={17} />
          <ControlLabel full={noiseSuppression ? 'Noise on' : 'Noise off'} short="Noise" />
          <span
            aria-hidden="true"
            className={`relative ml-0.5 inline-flex h-[18px] w-[30px] flex-none items-center rounded-full transition-colors ${
              noiseSuppression ? 'bg-[#22C55E]' : 'bg-[#2A303C]'
            }`}
          >
            <span
              className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all ${
                noiseSuppression ? 'left-[14px]' : 'left-[2px]'
              }`}
            />
          </span>
        </Button>

        <Button
          variant={settingsOpen ? 'default' : 'ghost'}
          size="pill"
          data-testid="settings-button"
          data-state={settingsOpen ? 'open' : 'closed'}
          aria-pressed={settingsOpen}
          aria-expanded={settingsOpen}
          aria-controls="call-settings-panel"
          aria-label={settingsOpen ? 'Close call settings' : 'Call settings'}
          onClick={onToggleSettings}
          disabled={!ready || leaving}
        >
          <Icon name="settings" size={17} />
          <ControlLabel full="Settings" short="Settings" />
        </Button>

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
