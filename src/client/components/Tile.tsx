import { useEffect, useRef } from 'react';
import type { LocalVideoTrack, RemoteAudioTrack, RemoteVideoTrack } from 'livekit-client';
import { initialsFor } from '../../shared/protocol';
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
      className={`tile tile--${role}${cameraOff ? ' is-camera-off' : ''}`}
      data-testid={`${prefix}-tile`}
      data-name={name}
      data-identity={identity}
      data-camera-off={cameraOff ? 'true' : 'false'}
      data-muted={micMuted ? 'true' : 'false'}
    >
      <video
        ref={videoRef}
        className={`tile-video${cameraOff ? ' is-hidden' : ''}`}
        data-testid={`${prefix}-video`}
        autoPlay
        playsInline
        muted={isLocal}
      />

      {cameraOff && (
        <div className="tile-placeholder" data-testid={`${prefix}-camera-off`}>
          <span className="tile-initials" aria-hidden="true">
            {initialsFor(name)}
          </span>
          <span className="tile-off-pill">
            <Icon name="videoOff" size={14} />
            {cameraOffLabel}
          </span>
        </div>
      )}

      {!isLocal && (
        <audio
          ref={audioRef}
          className="remote-audio"
          data-testid="remote-audio"
          data-live={audioTrack ? 'true' : 'false'}
          autoPlay
          playsInline
        />
      )}

      <div className="tile-plate">
        <span className="tile-name">{isLocal ? `${name} (you)` : name}</span>
      </div>

      {micMuted && (
        <span
          className="mute-badge"
          data-testid={isLocal ? 'local-mute-badge' : 'remote-mute-badge'}
          title={`${isLocal ? 'Your' : `${name}'s`} microphone is muted`}
        >
          <Icon name="micOff" size={15} />
          Muted
        </span>
      )}
    </article>
  );
}
