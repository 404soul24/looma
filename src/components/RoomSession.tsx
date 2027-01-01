import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import {
  ConnectionState,
  DisconnectReason,
  Room,
  RoomEvent,
  Track,
  type DataPacket_Kind,
  type LocalAudioTrack,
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
import {
  ROOM_DATA_TOPIC,
  decodeRoomData,
  encodeRoomData,
  normalizeChatText,
  roomInviteUrl,
  type JoinGrant,
  type ReactionEmoji,
  type RoomDataMessage,
} from '../shared/protocol';
import { SignalLogger } from '../lib/signal-logger';
import {
  isPushToTalkKey,
  orderWithFeatured,
  pickFloatingIdentity,
  rankedActiveSpeakers,
  resolveShortcut,
} from '../lib/call-controls';
import { supportsSpeakerSelection } from '../lib/media-devices';
import {
  audioCaptureOptions,
  cleanDeviceId,
  readCallPreferences,
  videoCaptureOptions,
  writeCallPreferences,
  type CallPreferences,
  type DeviceSelection,
} from '../lib/media-preferences';
import { useMediaDevices } from '../lib/use-media-devices';
import { Button } from './ui/button';
import { CallSettingsSheet } from './CallSettingsSheet';
import { ChatDrawer, type ChatMessage } from './ChatDrawer';
import { Controls, type ControlsState } from './Controls';
import { BrandMark, Icon } from './Icon';
import {
  MAX_BURSTS_PER_SENDER,
  REACTION_BURST_MS,
  ReactionBursts,
  ReactionPalette,
  type ReactionBurst,
} from './Reactions';
import { Roster, type RosterParticipant } from './Roster';
import { SignalLogPanel } from './SignalLogPanel';
import { ScreenTile, VideoTile } from './Tile';

interface RoomSessionProps {
  grant: JoinGrant;
  onLeave: () => void;
  initialDevices?: DeviceSelection;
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
  const device =
    context === 'microphone'
      ? 'microphone'
      : context === 'camera'
        ? 'camera'
        : context === 'screen'
          ? 'screen'
          : context === 'speaker'
            ? 'speaker'
            : 'device';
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

function remoteScreenTrack(participant: RemoteParticipant): RemoteVideoTrack | undefined {
  const publication = participant.getTrackPublication(Track.Source.ScreenShare);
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

let roomMessageSeq = 0;

type GridStageItem =
  | { kind: 'remote'; participant: RemoteParticipant }
  | { kind: 'local' };

function nextRoomMessageId(prefix: 'chat' | 'reaction'): string {
  roomMessageSeq += 1;
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${roomMessageSeq.toString(36)}-${random}`;
}

export function RoomSession({ grant, onLeave, initialDevices }: RoomSessionProps) {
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
  const [screenPending, setScreenPending] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [focusedShareId, setFocusedShareId] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [hands, setHands] = useState<Record<string, boolean>>({});
  const [bursts, setBursts] = useState<ReactionBurst[]>([]);
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false);
  const issueSeq = useRef(0);
  const leavingRef = useRef(false);
  const copyTimer = useRef<number | null>(null);
  const chatOpenRef = useRef(false);
  const handsRef = useRef<Record<string, boolean>>({});
  const stageRef = useRef<HTMLElement>(null);
  const burstTimers = useRef<Map<string, number>>(new Map());
  const seenChatIds = useRef<Set<string>>(new Set());
  const seenReactionIds = useRef<Set<string>>(new Set());

  const preferencesRef = useRef<CallPreferences | null>(null);
  if (!preferencesRef.current) preferencesRef.current = readCallPreferences();
  const [floatActiveSpeaker, setFloatActiveSpeaker] = useState(preferencesRef.current.floatActiveSpeaker);
  const floatActiveSpeakerRef = useRef(floatActiveSpeaker);
  floatActiveSpeakerRef.current = floatActiveSpeaker;
  const [noiseSuppression, setNoiseSuppression] = useState(preferencesRef.current.noiseSuppression);
  const noiseSuppressionRef = useRef(noiseSuppression);
  noiseSuppressionRef.current = noiseSuppression;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(false);
  settingsOpenRef.current = settingsOpen;
  const [devicePending, setDevicePending] = useState<MediaDeviceKind | null>(null);
  const devicePendingRef = useRef(false);
  const [noisePending, setNoisePending] = useState(false);
  const noisePendingRef = useRef(false);
  const [micId, setMicId] = useState(() => cleanDeviceId(initialDevices?.microphoneId) ?? '');
  const micIdRef = useRef(micId);
  micIdRef.current = micId;
  const [cameraId, setCameraId] = useState(() => cleanDeviceId(initialDevices?.cameraId) ?? '');
  const cameraIdRef = useRef(cameraId);
  cameraIdRef.current = cameraId;
  const [speakerId, setSpeakerId] = useState(() => cleanDeviceId(initialDevices?.speakerId) ?? '');
  const speakerIdRef = useRef(speakerId);
  speakerIdRef.current = speakerId;
  const [pushToTalkActive, setPushToTalkActive] = useState(false);
  const pttHeldRef = useRef(false);
  const pttChainRef = useRef<Promise<void>>(Promise.resolve());
  const [floatedIdentity, setFloatedIdentity] = useState<string | null>(null);
  const { devices, speakerSelectionSupported, refresh: refreshDevices } = useMediaDevices();
  const shortcutActionsRef = useRef({
    toggleMic: () => undefined as void,
    toggleCamera: () => undefined as void,
    toggleHand: () => undefined as void,
    startPushToTalk: () => undefined as void,
    endPushToTalk: () => undefined as void,
  });

  const setChatOpenState = (open: boolean) => {
    chatOpenRef.current = open;
    setChatOpen(open);
    if (open) setUnreadCount(0);
  };

  const updateHands = (updater: (previous: Record<string, boolean>) => Record<string, boolean>) => {
    const next = updater(handsRef.current);
    handsRef.current = next;
    setHands(next);
  };

  const publishRoomData = async (message: RoomDataMessage, destinationIdentities?: string[]) => {
    try {
      await room.localParticipant.publishData(encodeRoomData(message), {
        reliable: true,
        topic: ROOM_DATA_TOPIC,
        ...(destinationIdentities && destinationIdentities.length > 0 ? { destinationIdentities } : {}),
      });
    } catch (error) {
      console.warn('[looma] could not publish room data:', error);
    }
  };

  const burstAnchor = (identity: string, own: boolean): { xPct: number; yPct: number } => {
    const stage = stageRef.current;
    if (!stage) return { xPct: 50, yPct: 40 };
    const stageRect = stage.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return { xPct: 50, yPct: 40 };
    const selector = own
      ? '[data-testid="local-tile"]'
      : `[data-testid="remote-tile"][data-identity="${identity}"]`;
    const tile =
      stage.querySelector<HTMLElement>(selector) ??
      stage.querySelector<HTMLElement>('[data-testid="remote-tile"], [data-testid="local-tile"]');
    if (!tile) return { xPct: 50, yPct: 40 };
    const rect = tile.getBoundingClientRect();
    const x = Math.min(
      Math.max(rect.left - stageRect.left + rect.width / 2, 64),
      Math.max(stageRect.width - 64, 64),
    );
    const y = Math.min(
      Math.max(rect.top - stageRect.top + rect.height * 0.34, 54),
      Math.max(stageRect.height - 54, 54),
    );
    return { xPct: (x / stageRect.width) * 100, yPct: (y / stageRect.height) * 100 };
  };

  const addBurst = (
    id: string,
    emoji: ReactionEmoji,
    sender: { identity: string; name: string },
    own: boolean,
  ) => {
    const position = burstAnchor(sender.identity, own);
    const burst: ReactionBurst = {
      id,
      emoji,
      senderIdentity: sender.identity,
      senderName: sender.name,
      own,
      ...position,
    };
    setBursts((previous) => {
      const sameSender = previous.filter((item) => item.senderIdentity === sender.identity);
      const kept =
        sameSender.length >= MAX_BURSTS_PER_SENDER
          ? previous.filter((item) => item.id !== sameSender[0]?.id)
          : previous;
      return [...kept, burst];
    });
    const timer = window.setTimeout(() => {
      burstTimers.current.delete(id);
      setBursts((previous) => previous.filter((item) => item.id !== id));
    }, REACTION_BURST_MS);
    burstTimers.current.set(id, timer);
  };

  function addIssue(context: string, error: unknown) {
    const message = describeIssue(context, error);
    addIssueMessage(message);
  }

  function addIssueMessage(message: string) {
    setIssues((previous) => {
      if (previous.some((issue) => issue.message === message)) return previous;
      issueSeq.current += 1;
      return [...previous, { id: issueSeq.current, message }];
    });
  }

  const updateMicrophone = async (enabled: boolean) => {
    logger.log('media.mute_requested', { source: 'microphone', enabled, muted: !enabled });
    try {
      const audioOptions = audioCaptureOptions(noiseSuppressionRef.current, micIdRef.current || undefined);
      await room.localParticipant.setMicrophoneEnabled(enabled, enabled ? audioOptions : undefined);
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
      await room.localParticipant.setCameraEnabled(
        enabled,
        enabled ? videoCaptureOptions(cameraIdRef.current || undefined) : undefined,
      );
      logger.log('media.camera_applied', { source: 'camera', enabled, cameraOff: !enabled });
    } catch (error) {
      logger.log('media.camera_failed', { source: 'camera', enabled, ...errorInfo(error) });
      addIssue('camera', error);
    } finally {
      bump();
    }
  };

  const updateScreenShare = async (enabled: boolean) => {
    logger.log('media.screen_requested', { source: 'screen_share', enabled });
    try {
      await room.localParticipant.setScreenShareEnabled(enabled);
      logger.log('media.screen_applied', { source: 'screen_share', enabled });
    } catch (error) {
      // Dismissing the browser picker surfaces as AbortError in some browsers:
      // nothing was shared, so log it as cancelled rather than a failure.
      if (enabled && errorInfo(error).errorName === 'AbortError') {
        logger.log('media.screen_cancelled', { source: 'screen_share', ...errorInfo(error) });
      } else {
        logger.log('media.screen_failed', { source: 'screen_share', enabled, ...errorInfo(error) });
        addIssue('screen', error);
      }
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

    const sendHandSnapshot = (destinationIdentities?: string[]) => {
      const raised = Object.entries(handsRef.current)
        .filter(([, isRaised]) => isRaised)
        .map(([identity, isRaised]) => ({ identity, raised: isRaised }));
      const snapshot: RoomDataMessage = { kind: 'hand.state', hands: raised };
      void publishRoomData(snapshot, destinationIdentities);
    };

    const onParticipantConnected = (participant: RemoteParticipant) => {
      if (disposed) return;
      bump();
      logRemoteJoined(participant);
      // Replay raised hands to the late joiner (they missed earlier hand packets).
      sendHandSnapshot([participant.identity]);
    };

    const onParticipantDisconnected = (participant: RemoteParticipant) => {
      if (disposed) return;
      bump();
      loggedRemoteJoins.delete(participant.identity);
      updateHands((previous) => {
        if (!(participant.identity in previous)) return previous;
        const next = { ...previous };
        delete next[participant.identity];
        return next;
      });
      setBursts((previous) => previous.filter((item) => item.senderIdentity !== participant.identity));
      logger.log(
        'participant.left',
        { identity: participant.identity, remote: true },
        actorOf(participant),
      );
    };

    const onDataReceived = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _kind?: DataPacket_Kind,
      topic?: string,
    ) => {
      if (disposed) return;
      if (topic !== undefined && topic !== ROOM_DATA_TOPIC) return;
      if (!participant) return;
      const actor = actorOf(participant);
      if (actor.identity === room.localParticipant.identity) return;
      const message = decodeRoomData(payload);
      if (!message) return;
      switch (message.kind) {
        case 'chat': {
          if (seenChatIds.current.has(message.id)) return;
          seenChatIds.current.add(message.id);
          setMessages((previous) =>
            [
              ...previous,
              {
                id: message.id,
                senderIdentity: actor.identity,
                senderName: actor.name,
                text: message.text,
                ts: message.ts,
                own: false,
              },
            ].slice(-200),
          );
          if (!chatOpenRef.current) setUnreadCount((count) => Math.min(99, count + 1));
          logger.log('chat.message', { id: message.id, text: message.text }, actor);
          break;
        }
        case 'reaction': {
          if (seenReactionIds.current.has(message.id)) return;
          seenReactionIds.current.add(message.id);
          addBurst(message.id, message.emoji, actor, false);
          logger.log('reaction.sent', { id: message.id, emoji: message.emoji }, actor);
          break;
        }
        case 'hand': {
          updateHands((previous) => {
            const next = { ...previous };
            if (message.raised) next[actor.identity] = true;
            else delete next[actor.identity];
            return next;
          });
          logger.log(message.raised ? 'hand.raised' : 'hand.lowered', { raised: message.raised }, actor);
          break;
        }
        case 'hand.state': {
          updateHands((previous) => {
            const next = { ...previous };
            for (const entry of message.hands) {
              if (entry.identity === room.localParticipant.identity) continue;
              if (entry.raised) next[entry.identity] = true;
              else delete next[entry.identity];
            }
            return next;
          });
          break;
        }
      }
      bump();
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
      .on(RoomEvent.DataReceived, onDataReceived)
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
        const initialSpeaker = cleanDeviceId(initialDevices?.speakerId);
        if (initialSpeaker && supportsSpeakerSelection()) {
          logger.log('media.device_requested', { kind: 'audiooutput', deviceId: initialSpeaker });
          try {
            const applied = await room.switchActiveDevice('audiooutput', initialSpeaker);
            if (!applied) throw new Error('The selected speaker output did not accept the switch.');
            setSpeakerId(initialSpeaker);
            speakerIdRef.current = initialSpeaker;
            logger.log('media.device_applied', { kind: 'audiooutput', deviceId: initialSpeaker });
          } catch (error) {
            logger.log('media.device_failed', {
              kind: 'audiooutput',
              deviceId: initialSpeaker,
              ...errorInfo(error),
            });
            addIssue('speaker', error);
          }
        }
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
      for (const timer of burstTimers.current.values()) window.clearTimeout(timer);
      burstTimers.current.clear();
    };
  }, []);

  const handleToggleMic = async () => {
    if (micPending || leaving) return;
    if (pttHeldRef.current) {
      pttHeldRef.current = false;
      setPushToTalkActive(false);
    }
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

  const handleToggleScreenShare = async () => {
    if (screenPending || leaving) return;
    setScreenPending(true);
    await updateScreenShare(!room.localParticipant.isScreenShareEnabled);
    setScreenPending(false);
  };

  const handleToggleSettings = () => {
    setReactionPickerOpen(false);
    setSettingsOpen((previous) => {
      const next = !previous;
      settingsOpenRef.current = next;
      return next;
    });
  };

  const handleCloseSettings = () => {
    settingsOpenRef.current = false;
    setSettingsOpen(false);
  };

  const handleToggleFloatSpeaker = () => {
    const next = !floatActiveSpeakerRef.current;
    floatActiveSpeakerRef.current = next;
    setFloatActiveSpeaker(next);
    writeCallPreferences({ floatActiveSpeaker: next, noiseSuppression: noiseSuppressionRef.current });
  };

  const handleSelectMic = async (deviceId: string) => {
    if (!deviceId || devicePendingRef.current || leaving) return;
    devicePendingRef.current = true;
    setDevicePending('audioinput');
    logger.log('media.device_requested', { kind: 'audioinput', deviceId });
    const previous = micIdRef.current;
    try {
      const applied = await room.switchActiveDevice('audioinput', deviceId);
      if (!applied) throw new Error('The browser could not switch to that microphone.');
      const publication = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const track = publication?.track as LocalAudioTrack | undefined;
      let reported = deviceId;
      if (track && !track.isMuted && typeof track.getDeviceId === 'function') {
        try {
          reported = (await track.getDeviceId()) || deviceId;
        } catch {
          reported = deviceId;
        }
      }
      micIdRef.current = deviceId;
      setMicId(deviceId);
      logger.log('media.device_applied', { kind: 'audioinput', deviceId, reportedDeviceId: reported });
      await refreshDevices();
    } catch (error) {
      micIdRef.current = previous;
      setMicId(previous);
      logger.log('media.device_failed', { kind: 'audioinput', deviceId, ...errorInfo(error) });
      addIssue('microphone', error);
      await refreshDevices();
    } finally {
      devicePendingRef.current = false;
      setDevicePending(null);
      bump();
    }
  };

  const handleSelectCamera = async (deviceId: string) => {
    if (!deviceId || devicePendingRef.current || leaving) return;
    devicePendingRef.current = true;
    setDevicePending('videoinput');
    logger.log('media.device_requested', { kind: 'videoinput', deviceId });
    const previous = cameraIdRef.current;
    try {
      const applied = await room.switchActiveDevice('videoinput', deviceId);
      if (!applied) throw new Error('The browser could not switch to that camera.');
      const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
      const track = publication?.track as { isMuted?: boolean; getDeviceId?: () => Promise<string | undefined> } | undefined;
      let reported = deviceId;
      if (track && !track.isMuted && typeof track.getDeviceId === 'function') {
        try {
          reported = (await track.getDeviceId()) || deviceId;
        } catch {
          reported = deviceId;
        }
      }
      cameraIdRef.current = deviceId;
      setCameraId(deviceId);
      logger.log('media.device_applied', { kind: 'videoinput', deviceId, reportedDeviceId: reported });
      await refreshDevices();
    } catch (error) {
      cameraIdRef.current = previous;
      setCameraId(previous);
      logger.log('media.device_failed', { kind: 'videoinput', deviceId, ...errorInfo(error) });
      addIssue('camera', error);
      await refreshDevices();
    } finally {
      devicePendingRef.current = false;
      setDevicePending(null);
      bump();
    }
  };

  const handleSelectSpeaker = async (deviceId: string) => {
    if (!deviceId || devicePendingRef.current || leaving) return;
    if (!speakerSelectionSupported) {
      addIssueMessage('This browser does not let a page choose the speaker output.');
      return;
    }
    devicePendingRef.current = true;
    setDevicePending('audiooutput');
    logger.log('media.device_requested', { kind: 'audiooutput', deviceId });
    const previous = speakerIdRef.current;
    try {
      const applied = await room.switchActiveDevice('audiooutput', deviceId);
      if (!applied) throw new Error('The speaker output did not accept the switch.');
      speakerIdRef.current = deviceId;
      setSpeakerId(deviceId);
      logger.log('media.device_applied', { kind: 'audiooutput', deviceId });
      await refreshDevices();
    } catch (error) {
      speakerIdRef.current = previous;
      setSpeakerId(previous);
      logger.log('media.device_failed', { kind: 'audiooutput', deviceId, ...errorInfo(error) });
      addIssueMessage(
        `Could not switch the speaker output (${errorInfo(error).errorMessage || errorInfo(error).errorName}). Kept the previous speaker.`,
      );
      await refreshDevices();
    } finally {
      devicePendingRef.current = false;
      setDevicePending(null);
      bump();
    }
  };

  const handleToggleNoise = async () => {
    if (noisePendingRef.current || leaving) return;
    const previous = noiseSuppressionRef.current;
    const next = !previous;
    noisePendingRef.current = true;
    setNoisePending(true);
    logger.log('media.noise_requested', { enabled: next });
    try {
      const publication = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const track = publication?.track as LocalAudioTrack | undefined;
      if (track && typeof track.applyConstraints === 'function') {
        await track.applyConstraints({
          echoCancellation: true,
          autoGainControl: true,
          noiseSuppression: next,
        });
      }
      noiseSuppressionRef.current = next;
      setNoiseSuppression(next);
      writeCallPreferences({ floatActiveSpeaker: floatActiveSpeakerRef.current, noiseSuppression: next });
      logger.log('media.noise_applied', { enabled: next, liveTrack: Boolean(track) });
    } catch (error) {
      noiseSuppressionRef.current = previous;
      setNoiseSuppression(previous);
      const { errorName, errorMessage } = errorInfo(error);
      logger.log('media.noise_failed', { enabled: next, ...errorInfo(error) });
      addIssueMessage(
        `Could not turn ${next ? 'on' : 'off'} noise suppression (${errorMessage || errorName}). Kept it ${previous ? 'on' : 'off'}.`,
      );
    } finally {
      noisePendingRef.current = false;
      setNoisePending(false);
      bump();
    }
  };

  const startPushToTalk = () => {
    if (pttHeldRef.current || micPending || leaving || !mediaReady) return;
    if (room.localParticipant.isMicrophoneEnabled) return;
    pttHeldRef.current = true;
    setPushToTalkActive(true);
    pttChainRef.current = pttChainRef.current
      .then(async () => {
        if (!pttHeldRef.current || leavingRef.current) return;
        setMicPending(true);
        await updateMicrophone(true);
        setMicPending(false);
      })
      .catch(() => undefined);
  };

  const endPushToTalk = () => {
    if (!pttHeldRef.current) return;
    pttHeldRef.current = false;
    setPushToTalkActive(false);
    pttChainRef.current = pttChainRef.current
      .then(async () => {
        if (leavingRef.current || pttHeldRef.current) return;
        if (room.localParticipant.isMicrophoneEnabled) {
          setMicPending(true);
          await updateMicrophone(false);
          setMicPending(false);
        }
      })
      .catch(() => undefined);
  };

  const socialReady = connState === ConnectionState.Connected && !leaving;

  const handleToggleChat = () => {
    setReactionPickerOpen(false);
    setChatOpenState(!chatOpenRef.current);
  };

  const handleCloseChat = () => setChatOpenState(false);

  const handleSendChat = (rawText: string): boolean => {
    if (!socialReady) return false;
    const text = normalizeChatText(rawText);
    if (text === null) return false;
    const message: RoomDataMessage = {
      kind: 'chat',
      id: nextRoomMessageId('chat'),
      text,
      ts: Date.now(),
    };
    if (seenChatIds.current.has(message.id)) return false;
    seenChatIds.current.add(message.id);
    setMessages((previous) =>
      [
        ...previous,
        {
          id: message.id,
          senderIdentity: grant.identity,
          senderName: grant.name,
          text,
          ts: message.ts,
          own: true,
        },
      ].slice(-200),
    );
    logger.log('chat.message', { id: message.id, text });
    void publishRoomData(message);
    return true;
  };

  const handleToggleReactions = () => {
    if (!socialReady) {
      setReactionPickerOpen(false);
      return;
    }
    setReactionPickerOpen((previous) => !previous);
  };

  const handleReact = (emoji: ReactionEmoji) => {
    setReactionPickerOpen(false);
    if (!socialReady) return;
    const message: RoomDataMessage = {
      kind: 'reaction',
      id: nextRoomMessageId('reaction'),
      emoji,
      ts: Date.now(),
    };
    if (seenReactionIds.current.has(message.id)) return;
    seenReactionIds.current.add(message.id);
    addBurst(message.id, emoji, { identity: grant.identity, name: grant.name }, true);
    logger.log('reaction.sent', { id: message.id, emoji });
    void publishRoomData(message);
  };

  const handleToggleHand = () => {
    if (!socialReady) return;
    const nextRaised = !handsRef.current[grant.identity];
    updateHands((previous) => {
      const next = { ...previous };
      if (nextRaised) next[grant.identity] = true;
      else delete next[grant.identity];
      return next;
    });
    logger.log(nextRaised ? 'hand.raised' : 'hand.lowered', { raised: nextRaised });
    void publishRoomData({ kind: 'hand', raised: nextRaised, ts: Date.now() });
  };

  const handleLeave = async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    pttHeldRef.current = false;
    setPushToTalkActive(false);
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
  const localScreenPublication = localParticipant.getTrackPublication(Track.Source.ScreenShare);
  const localVideoTrack = localCameraPublication?.track as LocalVideoTrack | undefined;
  const localScreenTrack =
    localScreenPublication && !localScreenPublication.isMuted
      ? (localScreenPublication.track as LocalVideoTrack | undefined)
      : undefined;
  const micEnabled = localParticipant.isMicrophoneEnabled;
  const cameraEnabled = localParticipant.isCameraEnabled;
  const screenSharing = localParticipant.isScreenShareEnabled;
  // Every active share at once: remote shares first, then our own. Screen
  // tracks stay separate from camera tracks, so sharing never disturbs them.
  const shares: Array<{
    identity: string;
    name: string;
    isLocal: boolean;
    track: LocalVideoTrack | RemoteVideoTrack;
  }> = [];
  for (const participant of remotes) {
    const track = remoteScreenTrack(participant);
    if (track) {
      shares.push({
        identity: participant.identity,
        name: participant.name || participant.identity,
        isLocal: false,
        track,
      });
    }
  }
  if (localScreenTrack) {
    shares.push({ identity: grant.identity, name: grant.name, isLocal: true, track: localScreenTrack });
  }
  const localCameraOff = !cameraEnabled;
  const localCameraOffLabel =
    localCameraPublication || connState === ConnectionState.Disconnected ? 'Camera off' : 'Starting camera';
  const participantCount = 1 + remotes.length;
  const useGrid = remotes.length > 1;
  const localHandRaised = Boolean(hands[grant.identity]);
  // LiveKit can briefly keep a just-muted participant in activeSpeakers until
  // the next server update; never draw the speaking ring or float a muted tile.
  const mutedIdentities = new Set<string>();
  if (publicationMuted(localMicPublication)) mutedIdentities.add(grant.identity);
  for (const participant of remotes) {
    if (publicationMuted(participant.getTrackPublication(Track.Source.Microphone))) {
      mutedIdentities.add(participant.identity);
    }
  }
  const speakerLevels = room.activeSpeakers
    .filter((participant) => !mutedIdentities.has(participant.identity))
    .map((participant) => ({
      identity: participant.identity,
      audioLevel: participant.audioLevel,
    }));
  const rankedSpeakers = rankedActiveSpeakers(speakerLevels);
  const speakingIdentities = new Set(rankedSpeakers.map((speaker) => speaker.identity));
  const gridCandidateIdentities = [grant.identity, ...remotes.map((participant) => participant.identity)];
  const gridCandidateKey = gridCandidateIdentities.join('|');
  const topEligibleSpeaker =
    floatActiveSpeaker && useGrid
      ? pickFloatingIdentity(
          rankedSpeakers,
          gridCandidateIdentities.map((identity) => ({ identity })),
        )
      : null;
  const baseGridEntries: Array<{ identity: string; item: GridStageItem }> = [
    ...remotes.map((participant) => ({
      identity: participant.identity,
      item: { kind: 'remote' as const, participant },
    })),
    { identity: grant.identity, item: { kind: 'local' as const } },
  ];
  const orderedStageEntries = useGrid
    ? orderWithFeatured(baseGridEntries, floatActiveSpeaker ? floatedIdentity : null)
    : baseGridEntries.filter((entry) => entry.item.kind === 'remote');
  const featuredIdentity = floatActiveSpeaker && useGrid ? floatedIdentity : null;
  const floatActiveName = featuredIdentity
    ? featuredIdentity === grant.identity
      ? grant.name
      : (remotes.find((participant) => participant.identity === featuredIdentity)?.name || featuredIdentity)
    : null;
  const floatStatus = !floatActiveSpeaker
    ? 'Off — tiles stay in join order'
    : !useGrid
      ? 'On — floats once three or more people are here'
      : floatActiveName
        ? `${floatActiveName} is floating in the featured slot`
        : 'On — the loudest talker takes the featured tile';
  const roster: RosterParticipant[] = [
    {
      identity: grant.identity,
      name: grant.name,
      isLocal: true,
      micMuted: publicationMuted(localMicPublication),
      handRaised: localHandRaised,
    },
    ...remotes.map((participant) => ({
      identity: participant.identity,
      name: participant.name || participant.identity,
      isLocal: false,
      micMuted: publicationMuted(participant.getTrackPublication(Track.Source.Microphone)),
      handRaised: Boolean(hands[participant.identity]),
    })),
  ];
  const focusedShare =
    focusedShareId === null ? null : (shares.find((share) => share.identity === focusedShareId) ?? null);
  const focusActive = focusedShare !== null && shares.length > 1;
  const activeFocusedShareId = focusActive && focusedShare ? focusedShare.identity : '';

  useEffect(() => {
    if (
      focusedShareId !== null &&
      (shares.length <= 1 || !shares.some((share) => share.identity === focusedShareId))
    ) {
      setFocusedShareId(null);
    }
  }, [focusedShareId, shares]);

  useEffect(() => {
    if (!floatActiveSpeaker || !useGrid) {
      setFloatedIdentity(null);
      return;
    }
    if (topEligibleSpeaker) {
      setFloatedIdentity(topEligibleSpeaker);
      return;
    }
    setFloatedIdentity((previous) =>
      previous && gridCandidateIdentities.includes(previous) ? previous : null,
    );
    // gridCandidateKey keeps the effect stable while the set of people is unchanged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floatActiveSpeaker, useGrid, topEligibleSpeaker, gridCandidateKey]);

  shortcutActionsRef.current = {
    toggleMic: () => {
      void handleToggleMic();
    },
    toggleCamera: () => {
      void handleToggleCamera();
    },
    toggleHand: handleToggleHand,
    startPushToTalk,
    endPushToTalk,
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (settingsOpenRef.current) {
          settingsOpenRef.current = false;
          setSettingsOpen(false);
          return;
        }
        setReactionPickerOpen(false);
        if (chatOpenRef.current) {
          chatOpenRef.current = false;
          setChatOpen(false);
          setFocusedShareId(null);
          return;
        }
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        setFocusedShareId(null);
        return;
      }
      const action = resolveShortcut(event, document.activeElement);
      if (!action) return;
      if (action.type === 'push-to-talk') {
        event.preventDefault();
        shortcutActionsRef.current.startPushToTalk();
        return;
      }
      event.preventDefault();
      if (action.action === 'toggleMic') shortcutActionsRef.current.toggleMic();
      else if (action.action === 'toggleCamera') shortcutActionsRef.current.toggleCamera();
      else shortcutActionsRef.current.toggleHand();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (isPushToTalkKey(event)) shortcutActionsRef.current.endPushToTalk();
    };
    const onBlur = () => shortcutActionsRef.current.endPushToTalk();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => {
    if (!reactionPickerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-testid="reaction-palette"]') || target.closest('[data-testid="react-button"]')) {
        return;
      }
      setReactionPickerOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [reactionPickerOpen]);

  const toggleFocusedShare = (identity: string) => {
    setFocusedShareId((previous) => (previous === identity ? null : identity));
  };

  const controlsState: ControlsState =
    connState === ConnectionState.Disconnected ? 'unavailable' : mediaReady ? 'ready' : 'starting';

  const connDotColor =
    connState === ConnectionState.Connected
      ? '#22C55E'
      : connState === ConnectionState.Disconnected
        ? '#E5484D'
        : '#F59E0B';

  return (
    <div className="flex h-dvh flex-col bg-[#0A0D12] text-zinc-100" data-phase="room">
      <header className="flex h-[62px] flex-none items-center gap-3 border-b border-white/10 bg-[#0A0D12] px-4 lg:gap-4 lg:px-[22px]">
        <div className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <span className="text-[20px] font-bold leading-none tracking-tight">looma</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden text-[9.5px] font-bold uppercase tracking-[0.14em] text-zinc-500 sm:inline">Room</span>
          <span
            className="rounded-[10px] border border-white/10 bg-[#12161E] px-3 py-1.5 text-sm font-semibold text-zinc-100"
            data-testid="room-code"
          >
            {grant.room}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            data-testid="copy-link-button"
            onClick={handleCopyLink}
            title="Copy an invite link to this room"
          >
            <Icon name={copyState === 'copied' ? 'check' : 'link'} size={15} />
            <span className="hidden min-[480px]:inline">{copyState === 'copied' ? 'Copied' : 'Copy invite link'}</span>
          </Button>
          <span
            className="hidden text-xs text-emerald-300 lg:inline"
            data-testid="copy-link-feedback"
            role="status"
            aria-live="polite"
          >
            {copyState === 'copied'
              ? 'Invite link copied to clipboard'
              : copyState === 'failed'
                ? 'Clipboard unavailable — copy the address bar link'
                : ''}
          </span>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <span
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-white/10 bg-[#1A2029] px-3.5 py-[7px] text-xs font-semibold text-zinc-100"
            data-testid="connection-state"
            data-state={connState}
            role="status"
            aria-live="polite"
          >
            <span className="h-[7px] w-[7px] rounded-full" style={{ background: connDotColor }} aria-hidden="true" />
            {connectionLabel(connState)}
          </span>
          {shares.length > 0 && (
            <span
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#6366F1] px-3.5 py-[7px] text-xs font-bold text-white"
              data-testid="sharing-count"
            >
              <Icon name="screenShare" size={14} />
              {shares.length} sharing
            </span>
          )}
          <span
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-white/10 bg-[#12161E] px-3.5 py-[7px] text-xs font-semibold text-zinc-300"
            data-testid="participant-count"
          >
            <Icon name="users" size={15} />
            {participantCount} in room
          </span>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col gap-3 p-3 lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-4 lg:p-[18px]">
        <section
          ref={stageRef}
          className="relative min-h-[240px] shrink-0 overflow-hidden rounded-[18px] border border-white/10 bg-[linear-gradient(160deg,#3D465E_0%,#1E242F_55%,#12161D_100%)] lg:min-h-0"
          aria-label="Video stage"
        >
          {issues.length > 0 && (
            <div className="absolute left-3 right-3 top-3 z-20 space-y-2" data-testid="room-error">
              {issues.map((issue) => (
                <div
                  className="flex items-start gap-2.5 rounded-xl border border-red-400/30 bg-[#1A2029]/95 px-3.5 py-2.5 text-[12.5px] leading-snug text-red-100 shadow-lg"
                  role="alert"
                  key={issue.id}
                >
                  <span className="mt-px flex-none text-red-300">
                    <Icon name="alert" size={17} />
                  </span>
                  <p className="flex-1">{issue.message}</p>
                  <button
                    type="button"
                    className="flex-none rounded-md p-0.5 text-zinc-400 hover:text-zinc-100"
                    aria-label="Dismiss message"
                    onClick={() => setIssues((previous) => previous.filter((item) => item.id !== issue.id))}
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {remotes.length === 0 && shares.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A5B4FC]">Room open</p>
              <h2 className="text-[28px] font-bold leading-tight tracking-tight text-zinc-100">
                The room is <em className="font-bold not-italic text-[#A5B4FC]">quiet</em> for now.
              </h2>
              <p className="max-w-[42ch] text-[13px] leading-relaxed text-zinc-400">
                Share the invite link for <strong className="text-zinc-100">{grant.room}</strong> and the next person
                who joins lands right here.
              </p>
            </div>
          )}

          {shares.length > 0 ? (
            <div
              className="absolute inset-0 flex flex-col gap-2.5 bg-[#0D1117] p-2.5"
              data-testid="share-stage"
              data-focused-share={activeFocusedShareId}
            >
              {focusActive && focusedShare ? (
                <>
                  <div className="min-h-0 flex-1" data-testid="focused-share">
                    <ScreenTile
                      role={focusedShare.isLocal ? 'local' : 'remote'}
                      name={focusedShare.name}
                      identity={focusedShare.identity}
                      videoTrack={focusedShare.track}
                      focused
                      onToggleFocus={() => toggleFocusedShare(focusedShare.identity)}
                      className="rounded-[14px]"
                    />
                  </div>
                  <div
                    className="flex h-[104px] flex-none gap-2.5 overflow-x-auto max-lg:h-[84px]"
                    data-testid="other-shares-strip"
                    aria-label="Other shares"
                  >
                    {shares
                      .filter((share) => share.identity !== focusedShare.identity)
                      .map((share) => (
                        <div
                          key={share.identity}
                          className="h-full w-[168px] flex-none cursor-pointer overflow-hidden rounded-[12px] max-lg:w-[128px]"
                          data-testid="other-share-cell"
                          data-identity={share.identity}
                          onClick={() => setFocusedShareId(share.identity)}
                        >
                          <ScreenTile
                            role={share.isLocal ? 'local' : 'remote'}
                            name={share.name}
                            identity={share.identity}
                            videoTrack={share.track}
                            focused={false}
                            onToggleFocus={() => setFocusedShareId(share.identity)}
                            compact
                            className="rounded-[12px]"
                          />
                        </div>
                      ))}
                  </div>
                </>
              ) : (
                <div
                  className={
                    shares.length === 1
                      ? 'grid min-h-0 flex-1 grid-cols-1 grid-rows-1 gap-2.5'
                      : 'grid min-h-0 flex-1 auto-rows-fr grid-cols-1 gap-2.5 overflow-y-auto sm:grid-cols-2'
                  }
                >
                  {shares.map((share, index) => {
                    const isLastOddTile =
                      shares.length > 1 && shares.length % 2 === 1 && index === shares.length - 1;
                    return (
                      <div
                        key={share.identity}
                        className={isLastOddTile ? 'min-h-0 sm:col-span-2' : 'min-h-0'}
                      >
                        <ScreenTile
                          role={share.isLocal ? 'local' : 'remote'}
                          name={share.name}
                          identity={share.identity}
                          videoTrack={share.track}
                          focused={false}
                          onToggleFocus={
                            shares.length > 1 ? () => toggleFocusedShare(share.identity) : undefined
                          }
                          className="rounded-[14px]"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              <div
                className="flex h-[104px] flex-none gap-2.5 overflow-x-auto max-lg:h-[84px]"
                data-testid="camera-filmstrip"
                aria-label="Cameras while screens are being shared"
              >
                <div className="h-full w-[168px] flex-none overflow-hidden rounded-[12px] max-lg:w-[128px]">
                  <VideoTile
                    role="local"
                    name={grant.name}
                    identity={grant.identity}
                    videoTrack={localVideoTrack}
                    micMuted={publicationMuted(localMicPublication)}
                    cameraOff={localCameraOff}
                    cameraOffLabel={localCameraOffLabel}
                    handRaised={localHandRaised}
                    speaking={speakingIdentities.has(grant.identity)}
                    compact
                  />
                </div>
                {remotes.map((participant) => {
                  const displayName = participant.name || participant.identity;
                  const microphonePublication = participant.getTrackPublication(Track.Source.Microphone);
                  const videoTrack = remoteVideoTrack(participant);
                  return (
                    <div
                      key={participant.identity}
                      className="h-full w-[168px] flex-none overflow-hidden rounded-[12px] max-lg:w-[128px]"
                    >
                      <VideoTile
                        role="remote"
                        name={displayName}
                        identity={participant.identity}
                        videoTrack={videoTrack}
                        audioTrack={remoteAudioTrack(participant)}
                        micMuted={publicationMuted(microphonePublication)}
                        cameraOff={!videoTrack}
                        handRaised={Boolean(hands[participant.identity])}
                        speaking={speakingIdentities.has(participant.identity)}
                        compact
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
          <div
            className={
              useGrid
                ? `absolute inset-0 grid gap-2.5 bg-[#0D1117] p-2.5 ${
                    orderedStageEntries.length === 3
                      ? 'grid-cols-2 grid-rows-[1.25fr_1fr] lg:grid-cols-[1.45fr_1fr] lg:grid-rows-2'
                      : orderedStageEntries.length === 4
                        ? 'grid-cols-3 grid-rows-[1.15fr_0.85fr]'
                        : 'grid-cols-2 auto-rows-fr lg:grid-cols-3'
                  }`
                : 'absolute inset-0'
            }
            data-floated-identity={featuredIdentity ?? ''}
          >
            {useGrid
              ? orderedStageEntries.map((entry, index) => {
                  const featured = index === 0;
                  const tileClass = featured
                    ? orderedStageEntries.length === 3
                      ? 'rounded-[14px] max-lg:col-span-2 lg:row-span-2'
                      : orderedStageEntries.length === 4
                        ? 'rounded-[14px] col-span-3'
                        : 'rounded-[14px] max-lg:col-span-2'
                    : 'rounded-[14px]';
                  if (entry.item.kind === 'local') {
                    return (
                      <VideoTile
                        key={entry.identity}
                        role="local"
                        name={grant.name}
                        identity={grant.identity}
                        videoTrack={localVideoTrack}
                        micMuted={publicationMuted(localMicPublication)}
                        cameraOff={localCameraOff}
                        cameraOffLabel={localCameraOffLabel}
                        handRaised={localHandRaised}
                        speaking={speakingIdentities.has(grant.identity)}
                        compact={!featured}
                        className={tileClass}
                      />
                    );
                  }
                  const participant = entry.item.participant;
                  const displayName = participant.name || participant.identity;
                  const microphonePublication = participant.getTrackPublication(Track.Source.Microphone);
                  const videoTrack = remoteVideoTrack(participant);
                  return (
                    <VideoTile
                      key={entry.identity}
                      role="remote"
                      name={displayName}
                      identity={participant.identity}
                      videoTrack={videoTrack}
                      audioTrack={remoteAudioTrack(participant)}
                      micMuted={publicationMuted(microphonePublication)}
                      cameraOff={!videoTrack}
                      handRaised={Boolean(hands[participant.identity])}
                      speaking={speakingIdentities.has(participant.identity)}
                      compact={!featured}
                      className={tileClass}
                    />
                  );
                })
              : remotes.map((participant) => {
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
                      handRaised={Boolean(hands[participant.identity])}
                      speaking={speakingIdentities.has(participant.identity)}
                    />
                  );
                })}
          </div>

          {!useGrid && (
            <div
              className={`absolute bottom-4 right-4 z-10 h-[120px] w-[190px] overflow-hidden rounded-[14px] border-2 border-white/40 shadow-[0_14px_30px_rgba(0,0,0,0.4)] max-lg:h-[84px] max-lg:w-[128px] ${
                chatOpen ? 'lg:right-[386px]' : ''
              }`}
            >
              <VideoTile
                role="local"
                name={grant.name}
                identity={grant.identity}
                videoTrack={localVideoTrack}
                micMuted={publicationMuted(localMicPublication)}
                cameraOff={localCameraOff}
                cameraOffLabel={localCameraOffLabel}
                handRaised={localHandRaised}
                speaking={speakingIdentities.has(grant.identity)}
                compact
              />
            </div>
          )}
            </>
          )}

          {chatOpen && (
            <ChatDrawer
              messages={messages}
              disabled={!socialReady}
              onSend={handleSendChat}
              onClose={handleCloseChat}
            />
          )}
          <ReactionBursts bursts={bursts} />
        </section>

        <div className="flex min-h-0 flex-col gap-3 lg:h-full" data-testid="right-rail">
          {settingsOpen ? (
            <CallSettingsSheet
              devices={devices}
              speakerSelectionSupported={speakerSelectionSupported}
              micId={micId}
              cameraId={cameraId}
              speakerId={speakerId}
              devicePending={devicePending}
              onSelectMic={(deviceId) => void handleSelectMic(deviceId)}
              onSelectCamera={(deviceId) => void handleSelectCamera(deviceId)}
              onSelectSpeaker={(deviceId) => void handleSelectSpeaker(deviceId)}
              floatActiveSpeaker={floatActiveSpeaker}
              onToggleFloatSpeaker={handleToggleFloatSpeaker}
              floatStatus={floatStatus}
              onClose={handleCloseSettings}
            />
          ) : (
            <>
              <Roster participants={roster} />
              <SignalLogPanel entries={entries} />
            </>
          )}
        </div>
      </main>

      <div className="relative flex-none" data-testid="controls-dock">
        {reactionPickerOpen && <ReactionPalette onReact={handleReact} />}
        {pushToTalkActive && (
          <div
            className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-[#22C55E]/45 bg-[#0A0D12]/95 px-3.5 py-1.5 text-[11px] font-bold text-emerald-100 shadow-[0_10px_26px_rgba(0,0,0,0.45)] backdrop-blur"
            role="status"
            aria-live="polite"
            data-testid="push-to-talk-banner"
          >
            <span className="h-2 w-2 rounded-full bg-[#22C55E]" aria-hidden="true" />
            Push-to-talk live
            <span className="font-semibold text-emerald-200/70">release Space to mute</span>
            <kbd className="rounded-md border border-white/15 bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-extrabold tracking-[0.08em] text-emerald-100">
              SPACE HELD
            </kbd>
          </div>
        )}
        <Controls
          state={controlsState}
          micEnabled={micEnabled}
          cameraEnabled={cameraEnabled}
          screenSharing={screenSharing}
          micPending={micPending}
          cameraPending={cameraPending}
          screenPending={screenPending}
          leaving={leaving}
          socialReady={socialReady}
          chatOpen={chatOpen}
          unreadCount={unreadCount}
          reactionPickerOpen={reactionPickerOpen}
          handRaised={localHandRaised}
          settingsOpen={settingsOpen}
          noiseSuppression={noiseSuppression}
          noisePending={noisePending}
          pushToTalkActive={pushToTalkActive}
          onToggleMic={() => void handleToggleMic()}
          onToggleCamera={() => void handleToggleCamera()}
          onToggleScreenShare={() => void handleToggleScreenShare()}
          onToggleChat={handleToggleChat}
          onToggleReactions={handleToggleReactions}
          onToggleHand={handleToggleHand}
          onToggleNoise={() => void handleToggleNoise()}
          onToggleSettings={handleToggleSettings}
          onLeave={() => void handleLeave()}
        />
      </div>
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
