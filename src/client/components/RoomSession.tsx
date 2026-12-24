import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import {
  ConnectionState,
  DisconnectReason,
  Room,
  RoomEvent,
  Track,
  type LocalTrackPublication,
  type LocalVideoTrack,
  type Participant,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type RemoteVideoTrack,
  type TrackPublication,
} from 'livekit-client';
import { roomInviteUrl, type JoinGrant } from '../../shared/protocol';
import { SignalLogger } from '../lib/signal-logger';
import { Controls, type ControlsState } from './Controls';
import { BrandMark, Icon } from './Icon';
import { SignalLogPanel } from './SignalLogPanel';
import { VideoTile } from './Tile';

interface RoomSessionProps {
  grant: JoinGrant;
  onLeave: () => void;
}

interface RoomIssue {
  id: number;
  message: string;
}

const CONNECTION_LABELS: Record<string, string> = {
  [ConnectionState.Disconnected]: 'Disconnected',
  [ConnectionState.Connecting]: 'Connecting',
  [ConnectionState.Connected]: 'Connected',
  [ConnectionState.Reconnecting]: 'Reconnecting',
  [ConnectionState.SignalReconnecting]: 'Reconnecting',
};

function connectionLabel(state: ConnectionState): string {
  return CONNECTION_LABELS[state] ?? 'Connecting';
}

function errorInfo(error: unknown): { errorName: string; errorMessage: string } {
  if (error instanceof Error) {
    return { errorName: error.name || 'Error', errorMessage: error.message || 'Unknown error' };
  }
  return { errorName: 'Error', errorMessage: String(error) };
}

function describeIssue(context: string, error: unknown): string {
  const { errorName, errorMessage } = errorInfo(error);
  if (context === 'connection') {
    return 'Could not connect to the room. Check that the LiveKit server is running, then try again.';
  }
  const device = context === 'microphone' ? 'microphone' : context === 'camera' ? 'camera' : 'device';
  switch (errorName) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `Your browser blocked access to the ${device}. Allow it in the address bar, then try again.`;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return `No ${device} was found. Connect one, then try again.`;
    case 'NotReadableError':
      return `Your ${device} is busy in another app. Close that app, then try again.`;
    case 'OverconstrainedError':
      return `Your ${device} could not match the requested settings.`;
    default:
      return `Could not start the ${device}${errorMessage ? `: ${errorMessage}` : '.'}`;
  }
}

function disconnectReasonLabel(reason: DisconnectReason | undefined): string {
  if (reason === undefined) return 'unknown';
  const table = DisconnectReason as unknown as Record<number, string>;
  return table[reason] ?? String(reason);
}

function remoteVideoTrack(participant: RemoteParticipant): RemoteVideoTrack | undefined {
  const publication = participant.getTrackPublication(Track.Source.Camera);
  if (!publication || publication.isMuted || !publication.track) return undefined;
  return publication.track as RemoteVideoTrack;
}

function remoteAudioTrack(participant: RemoteParticipant): RemoteAudioTrack | undefined {
  const publication = participant.getTrackPublication(Track.Source.Microphone);
  return publication?.track as RemoteAudioTrack | undefined;
}

function publicationMuted(publication: TrackPublication | undefined): boolean {
  return Boolean(publication?.isMuted);
}

export function RoomSession({ grant, onLeave }: RoomSessionProps) {
  const [room] = useState(
    () =>
      new Room({
        adaptiveStream: false,
        dynacast: true,
      }),
  );
  const loggerRef = useRef<SignalLogger | null>(null);
  if (!loggerRef.current) {
    loggerRef.current = new SignalLogger(grant.room, { identity: grant.identity, name: grant.name });
  }
  const logger = loggerRef.current;

  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [connState, setConnState] = useState<ConnectionState>(ConnectionState.Connecting);
  const [issues, setIssues] = useState<RoomIssue[]>([]);
  const [micPending, setMicPending] = useState(false);
  const [cameraPending, setCameraPending] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const issueSeq = useRef(0);
  const leavingRef = useRef(false);
  const copyTimer = useRef<number | null>(null);

  function addIssue(context: string, error: unknown) {
    const message = describeIssue(context, error);
    setIssues((previous) => {
      if (previous.some((issue) => issue.message === message)) return previous;
      issueSeq.current += 1;
      return [...previous, { id: issueSeq.current, message }];
    });
  }

  const updateMicrophone = async (enabled: boolean) => {
    logger.log('media.mute_requested', { source: 'microphone', enabled, muted: !enabled });
    try {
      await room.localParticipant.setMicrophoneEnabled(enabled);
      logger.log('media.mute_applied', { source: 'microphone', enabled, muted: !enabled });
    } catch (error) {
      logger.log('media.mute_failed', { source: 'microphone', enabled, ...errorInfo(error) });
      addIssue('microphone', error);
    } finally {
      bump();
    }
  };

  const updateCamera = async (enabled: boolean) => {
    logger.log('media.camera_requested', { source: 'camera', enabled, cameraOff: !enabled });
    try {
      await room.localParticipant.setCameraEnabled(enabled);
      logger.log('media.camera_applied', { source: 'camera', enabled, cameraOff: !enabled });
    } catch (error) {
      logger.log('media.camera_failed', { source: 'camera', enabled, ...errorInfo(error) });
      addIssue('camera', error);
    } finally {
      bump();
    }
  };

  useEffect(() => {
    let disposed = false;
    let previousConnection: ConnectionState | null = null;
    const loggedRemoteJoins = new Set<string>();

    const actorOf = (participant: { identity: string; name?: string }) => ({
      identity: participant.identity,
      name: participant.name || participant.identity,
    });

    const logRemoteJoined = (participant: RemoteParticipant) => {
      // LiveKit does not replay ParticipantConnected for people already in the
      // room when we connect, so seed those from room state without double-logging.
      if (loggedRemoteJoins.has(participant.identity)) return;
      loggedRemoteJoins.add(participant.identity);
      logger.log(
        'participant.joined',
        { identity: participant.identity, remote: true },
        actorOf(participant),
      );
    };

    const recordConnectionState = (state: ConnectionState, extra: Record<string, unknown> = {}) => {
      if (previousConnection === state) return;
      logger.log('connection.state_changed', {
        state,
        ...(previousConnection ? { previous: previousConnection } : {}),
        ...extra,
      });
      previousConnection = state;
    };

    const onConnectionStateChanged = (state: ConnectionState) => {
      if (disposed) return;
      // RoomEvent.Disconnected records this transition with its reason.
      if (state !== ConnectionState.Disconnected) recordConnectionState(state);
      setConnState(state);
      bump();
    };

    const onParticipantConnected = (participant: RemoteParticipant) => {
      if (disposed) return;
      bump();
      logRemoteJoined(participant);
    };

    const onParticipantDisconnected = (participant: RemoteParticipant) => {
      if (disposed) return;
      bump();
      loggedRemoteJoins.delete(participant.identity);
      logger.log(
        'participant.left',
        { identity: participant.identity, remote: true },
        actorOf(participant),
      );
    };

    const onLocalTrackPublished = (publication: LocalTrackPublication) => {
      if (disposed) return;
      bump();
      logger.log('track.published', {
        trackSid: publication.trackSid,
        kind: publication.kind,
        source: publication.source,
      });
    };

    const onLocalTrackUnpublished = (publication: LocalTrackPublication) => {
      if (disposed) return;
      bump();
      logger.log('track.unpublished', {
        trackSid: publication.trackSid,
        kind: publication.kind,
        source: publication.source,
      });
    };

    const onTrackSubscribed = (
      track: RemoteTrack,
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (disposed) return;
      bump();
      logger.log(
        'track.subscribed',
        {
          trackSid: publication.trackSid,
          kind: track.kind,
          source: publication.source,
          participantIdentity: participant.identity,
        },
        actorOf(participant),
      );
    };

    const onTrackUnsubscribed = (
      track: RemoteTrack,
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (disposed) return;
      bump();
      logger.log(
        'track.unsubscribed',
        {
          trackSid: publication.trackSid,
          kind: track.kind,
          source: publication.source,
          participantIdentity: participant.identity,
        },
        actorOf(participant),
      );
    };

    const onTrackMuted = (publication: TrackPublication, participant: Participant) => {
      if (disposed) return;
      bump();
      if (participant.identity === room.localParticipant.identity) return;
      logger.log(
        'track.muted',
        { trackSid: publication.trackSid, kind: publication.kind, source: publication.source },
        actorOf(participant),
      );
    };

    const onTrackUnmuted = (publication: TrackPublication, participant: Participant) => {
      if (disposed) return;
      bump();
      if (participant.identity === room.localParticipant.identity) return;
      logger.log(
        'track.unmuted',
        { trackSid: publication.trackSid, kind: publication.kind, source: publication.source },
        actorOf(participant),
      );
    };

    const onTrackSubscriptionFailed = (trackSid: string, participant: RemoteParticipant, reason?: unknown) => {
      if (disposed) return;
      const { errorName, errorMessage } = errorInfo(reason ?? `Subscription failed for ${trackSid}`);
      logger.log(
        'media.error',
        { context: 'subscribe', trackSid, errorName, errorMessage },
        actorOf(participant),
      );
      addIssue('subscribe', reason ?? new Error(`Could not subscribe to ${participant.name || 'a participant'}'s track.`));
    };

    const onMediaDevicesError = (error: Error, kind?: MediaDeviceKind) => {
      if (disposed) return;
      const context = kind === 'audioinput' ? 'microphone' : kind === 'videoinput' ? 'camera' : 'device';
      logger.log('media.error', { context, ...errorInfo(error) });
      addIssue(context, error);
    };

    const onDisconnected = (reason?: DisconnectReason) => {
      if (disposed) return;
      const reasonLabel = disconnectReasonLabel(reason);
      recordConnectionState(ConnectionState.Disconnected, { reason: reasonLabel });
      setConnState(ConnectionState.Disconnected);
      bump();
      if (!leavingRef.current) {
        logger.log('media.error', {
          context: 'connection',
          errorName: 'Disconnected',
          errorMessage: `Connection closed unexpectedly (${reasonLabel})`,
        });
        addIssue('connection', new Error(`Connection closed (${reasonLabel})`));
      }
    };

    room
      .on(RoomEvent.ConnectionStateChanged, onConnectionStateChanged)
      .on(RoomEvent.ParticipantConnected, onParticipantConnected)
      .on(RoomEvent.ParticipantDisconnected, onParticipantDisconnected)
      .on(RoomEvent.LocalTrackPublished, onLocalTrackPublished)
      .on(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished)
      .on(RoomEvent.TrackSubscribed, onTrackSubscribed)
      .on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed)
      .on(RoomEvent.TrackMuted, onTrackMuted)
      .on(RoomEvent.TrackUnmuted, onTrackUnmuted)
      .on(RoomEvent.TrackSubscriptionFailed, onTrackSubscriptionFailed)
      .on(RoomEvent.MediaDevicesError, onMediaDevicesError)
      .on(RoomEvent.Disconnected, onDisconnected)
      .on(RoomEvent.ActiveSpeakersChanged, () => bump());

    const connect = async () => {
      setConnState(ConnectionState.Connecting);
      try {
        await room.connect(grant.url, grant.token, { autoSubscribe: true });
        if (disposed) return;
        logger.log('participant.joined', { identity: grant.identity, remote: false });
        for (const participant of room.remoteParticipants.values()) logRemoteJoined(participant);
        bump();
        // Publish both devices even if one fails, so a missing camera never
        // blocks the microphone (and the failure is visible in the log).
        await updateMicrophone(true);
        await updateCamera(true);
        if (disposed) return;
        setMediaReady(true);
      } catch (error) {
        if (disposed) return;
        logger.log('media.error', { context: 'connection', ...errorInfo(error) });
        addIssue('connection', error);
        setConnState(room.state);
        bump();
      }
    };
    void connect();

    return () => {
      disposed = true;
      room.removeAllListeners();
      stopLocalTracks(room);
      void room.disconnect(true).catch(() => undefined);
    };
    // The room instance and grant are fixed for the lifetime of this session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, grant]);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const handleToggleMic = async () => {
    if (micPending || leaving) return;
    setMicPending(true);
    await updateMicrophone(!room.localParticipant.isMicrophoneEnabled);
    setMicPending(false);
  };

  const handleToggleCamera = async () => {
    if (cameraPending || leaving) return;
    setCameraPending(true);
    await updateCamera(!room.localParticipant.isCameraEnabled);
    setCameraPending(false);
  };

  const handleLeave = async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    logger.log('room.left', { identity: grant.identity });
    stopLocalTracks(room);
    try {
      await room.disconnect(true);
    } catch {
      // Already disconnected is fine.
    }
    await logger.flush();
    onLeave();
  };

  const handleCopyLink = async () => {
    const link = roomInviteUrl(`${window.location.origin}${window.location.pathname}`, grant.room);
    let copied = false;
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
    } catch {
      copied = legacyCopy(link);
    }
    setCopyState(copied ? 'copied' : 'failed');
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyState('idle'), 2400);
  };

  const localParticipant = room.localParticipant;
  const remotes = Array.from(room.remoteParticipants.values());
  const entries = useSyncExternalStore(logger.subscribe, logger.getSnapshot);
  const localCameraPublication = localParticipant.getTrackPublication(Track.Source.Camera);
  const localMicPublication = localParticipant.getTrackPublication(Track.Source.Microphone);
  const localVideoTrack = localCameraPublication?.track as LocalVideoTrack | undefined;
  const micEnabled = localParticipant.isMicrophoneEnabled;
  const cameraEnabled = localParticipant.isCameraEnabled;
  const localCameraOff = !cameraEnabled;
  const localCameraOffLabel =
    localCameraPublication || connState === ConnectionState.Disconnected ? 'Camera off' : 'Starting camera';
  const participantCount = 1 + remotes.length;
  const useGrid = remotes.length > 1;
  const controlsState: ControlsState =
    connState === ConnectionState.Disconnected ? 'unavailable' : mediaReady ? 'ready' : 'starting';

  return (
    <div className="room-shell" data-phase="room">
      <header className="room-header">
        <div className="room-brand">
          <BrandMark size={26} />
          <span className="brand-name">Looma</span>
        </div>

        <div className="room-ident">
          <span className="room-label">Room</span>
          <span className="room-code" data-testid="room-code">
            {grant.room}
          </span>
          <button
            type="button"
            className="copy-button"
            data-testid="copy-link-button"
            onClick={handleCopyLink}
            title="Copy an invite link to this room"
          >
            <Icon name={copyState === 'copied' ? 'check' : 'link'} size={16} />
            <span>{copyState === 'copied' ? 'Copied' : 'Copy invite link'}</span>
          </button>
          <span className="copy-feedback" data-testid="copy-link-feedback" role="status" aria-live="polite">
            {copyState === 'copied'
              ? 'Invite link copied to clipboard'
              : copyState === 'failed'
                ? 'Clipboard unavailable — copy the address bar link'
                : ''}
          </span>
        </div>

        <div className="room-status">
          <span
            className={`conn-pill conn-pill--${connState}`}
            data-testid="connection-state"
            data-state={connState}
            role="status"
            aria-live="polite"
          >
            <span className="conn-dot" aria-hidden="true" />
            {connectionLabel(connState)}
          </span>
          <span className="count-pill" data-testid="participant-count">
            <Icon name="users" size={16} />
            {participantCount} in room
          </span>
        </div>
      </header>

      <main className="room-main">
        <section className="stage" aria-label="Video stage">
          {issues.length > 0 && (
            <div className="issue-stack" data-testid="room-error">
              {issues.map((issue) => (
                <div className="issue" role="alert" key={issue.id}>
                  <Icon name="alert" size={19} />
                  <p>{issue.message}</p>
                  <button
                    type="button"
                    className="issue-dismiss"
                    aria-label="Dismiss message"
                    onClick={() => setIssues((previous) => previous.filter((item) => item.id !== issue.id))}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {remotes.length === 0 && (
            <div className="stage-empty">
              <p className="stage-empty-kicker">Room open</p>
              <h2 className="stage-empty-title">
                The room is <em>quiet</em> for now.
              </h2>
              <p className="stage-empty-text">
                Share the invite link for <strong>{grant.room}</strong> and the next person who joins lands right here.
              </p>
            </div>
          )}

          <div className={`stage-tiles${useGrid ? ' is-grid' : ' is-single'}`}>
            {remotes.map((participant) => {
              const displayName = participant.name || participant.identity;
              const microphonePublication = participant.getTrackPublication(Track.Source.Microphone);
              const videoTrack = remoteVideoTrack(participant);
              return (
                <VideoTile
                  key={participant.identity}
                  role="remote"
                  name={displayName}
                  identity={participant.identity}
                  videoTrack={videoTrack}
                  audioTrack={remoteAudioTrack(participant)}
                  micMuted={publicationMuted(microphonePublication)}
                  cameraOff={!videoTrack}
                />
              );
            })}
          </div>

          {!useGrid && (
            <div className="pip">
              <VideoTile
                role="local"
                name={grant.name}
                identity={grant.identity}
                videoTrack={localVideoTrack}
                micMuted={publicationMuted(localMicPublication)}
                cameraOff={localCameraOff}
                cameraOffLabel={localCameraOffLabel}
              />
            </div>
          )}
        </section>

        <SignalLogPanel entries={entries} />
      </main>

      <Controls
        state={controlsState}
        micEnabled={micEnabled}
        cameraEnabled={cameraEnabled}
        micPending={micPending}
        cameraPending={cameraPending}
        leaving={leaving}
        onToggleMic={() => void handleToggleMic()}
        onToggleCamera={() => void handleToggleCamera()}
        onLeave={() => void handleLeave()}
      />
    </div>
  );
}

function stopLocalTracks(room: Room): void {
  try {
    for (const publication of room.localParticipant.trackPublications.values()) {
      publication.track?.stop();
    }
  } catch {
    // A half-constructed participant is harmless during teardown.
  }
}

function legacyCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
