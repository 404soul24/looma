'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  audioCaptureOptions,
  cleanDeviceId,
  videoCaptureOptions,
  type DeviceSelection,
} from './media-preferences';
import { useMediaDevices } from './use-media-devices';

export type CaptureStatus = 'requesting' | 'ready' | 'denied' | 'missing' | 'busy' | 'error';

export interface CaptureState {
  status: CaptureStatus;
  message: string | null;
  deviceId: string | null;
}

const REQUESTING: CaptureState = { status: 'requesting', message: null, deviceId: null };

function describeCaptureError(error: unknown, kind: 'microphone' | 'camera'): { status: CaptureStatus; message: string } {
  const name = error instanceof Error ? error.name : '';
  const detail = error instanceof Error ? error.message : '';
  const label = kind === 'microphone' ? 'Microphone' : 'Camera';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return {
        status: 'denied',
        message: `${label} access is blocked. Allow it in the address bar, then try again.`,
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        status: 'missing',
        message: kind === 'microphone' ? 'No microphone found. Connect one, then try again.' : 'No camera found. Connect one, then try again.',
      };
    case 'NotReadableError':
      return { status: 'busy', message: `Your ${kind} is busy in another app. Close it, then try again.` };
    case 'OverconstrainedError':
      return { status: 'missing', message: `The selected ${kind} is no longer available. Pick another device.` };
    default:
      return {
        status: 'error',
        message: `Could not start the ${kind}${detail ? `: ${detail}` : '.'}`,
      };
  }
}

/**
 * Lobby haircheck: requests mic + camera, exposes the preview stream and a
 * smoothed mic level, follows the chosen devices, and releases every preview
 * track and audio node when the lobby unmounts or the user joins.
 */
export function useHaircheck(
  initialSelection: DeviceSelection,
  noiseSuppression: boolean,
  onSelectionChange?: (selection: DeviceSelection) => void,
) {
  const { devices, speakerSelectionSupported, refresh } = useMediaDevices();
  const initialSelectionRef = useRef<DeviceSelection>({
    microphoneId: cleanDeviceId(initialSelection.microphoneId),
    cameraId: cleanDeviceId(initialSelection.cameraId),
    speakerId: cleanDeviceId(initialSelection.speakerId),
  });
  const [selection, setSelection] = useState<DeviceSelection>(() => ({ ...initialSelectionRef.current }));
  const selectionRef = useRef(selection);
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;

  const [mic, setMic] = useState<CaptureState>(REQUESTING);
  const [camera, setCamera] = useState<CaptureState>(REQUESTING);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [micLevel, setMicLevel] = useState(0);

  const audioTrackRef = useRef<MediaStreamTrack | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioTokenRef = useRef(0);
  const videoTokenRef = useRef(0);
  const releasedRef = useRef(false);
  const startedRef = useRef(false);

  const updateSelection = useCallback((patch: Partial<DeviceSelection>) => {
    const next = { ...selectionRef.current, ...patch };
    selectionRef.current = next;
    setSelection(next);
    onSelectionChangeRef.current?.(next);
  }, []);

  const stopTrack = (track: MediaStreamTrack | null) => {
    try {
      track?.stop();
    } catch {
      // Track already ended.
    }
  };

  const stopMeterLoop = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      sourceNodeRef.current?.disconnect();
    } catch {
      // Node already disconnected.
    }
    try {
      analyserRef.current?.disconnect();
    } catch {
      // Node already disconnected.
    }
    sourceNodeRef.current = null;
    analyserRef.current = null;
  };

  const closeAudioContext = () => {
    const context = audioContextRef.current;
    audioContextRef.current = null;
    if (context && context.state !== 'closed') {
      void context.close().catch(() => undefined);
    }
  };

  const startMeter = (track: MediaStreamTrack) => {
    stopMeterLoop();
    try {
      let context = audioContextRef.current;
      if (!context || context.state === 'closed') {
        context = new AudioContext();
        audioContextRef.current = context;
      }
      void context.resume().catch(() => undefined);
      const source = context.createMediaStreamSource(new MediaStream([track]));
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);
      sourceNodeRef.current = source;
      analyserRef.current = analyser;
      const samples = new Float32Array(analyser.fftSize);
      let lastSample = 0;
      const tick = (time: number) => {
        rafRef.current = requestAnimationFrame(tick);
        if (time - lastSample < 33) return;
        lastSample = time;
        const current = analyserRef.current;
        if (!current) return;
        current.getFloatTimeDomainData(samples);
        let sum = 0;
        for (let index = 0; index < samples.length; index += 1) {
          const value = samples[index] ?? 0;
          sum += value * value;
        }
        const rms = Math.sqrt(sum / samples.length);
        const normalized = Math.min(1, Math.max(0, (rms - 0.004) * 4));
        const snapped = Math.round(normalized * 100) / 100;
        setMicLevel((previous) => (Math.abs(previous - snapped) > 0.01 ? snapped : previous));
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // A missing AudioContext should never stop the preview itself.
    }
  };

  const startAudio = async (requestedId: string | undefined, previousId: string | undefined) => {
    const token = ++audioTokenRef.current;
    const hadTrack = audioTrackRef.current !== null;
    setMic((previous) => ({ ...previous, status: 'requesting', message: null }));
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMic({
        status: 'error',
        message: 'This browser cannot access microphones here. Open the page over HTTPS or localhost.',
        deviceId: null,
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioCaptureOptions(noiseSuppression, requestedId),
        video: false,
      });
      if (token !== audioTokenRef.current || releasedRef.current) {
        stream.getTracks().forEach((track) => traceSafeStop(track));
        return;
      }
      const track = stream.getAudioTracks()[0];
      if (!track) {
        stream.getTracks().forEach((item) => stopTrack(item));
        throw new DOMException('No audio track was provided', 'NotFoundError');
      }
      stopTrack(audioTrackRef.current);
      audioTrackRef.current = track;
      const actualId = cleanDeviceId(track.getSettings().deviceId) ?? cleanDeviceId(requestedId) ?? null;
      track.addEventListener('ended', () => {
        if (token !== audioTokenRef.current || releasedRef.current) return;
        setMic({
          status: 'missing',
          message: 'The microphone disconnected. Reconnect it or pick another device.',
          deviceId: null,
        });
        stopMeterLoop();
        setMicLevel(0);
      });
      setMic({ status: 'ready', message: null, deviceId: actualId });
      startMeter(track);
      if (actualId) updateSelection({ microphoneId: actualId });
      void refresh();
    } catch (error) {
      if (token !== audioTokenRef.current || releasedRef.current) return;
      const issue = describeCaptureError(error, 'microphone');
      if (hadTrack) {
        if (previousId) updateSelection({ microphoneId: previousId });
        setMic((previous) => ({ ...previous, status: 'ready', message: issue.message }));
      } else {
        setMic({ status: issue.status, message: issue.message, deviceId: null });
        setMicLevel(0);
      }
    }
  };

  const startVideo = async (requestedId: string | undefined, previousId: string | undefined) => {
    const token = ++videoTokenRef.current;
    const hadTrack = videoTrackRef.current !== null;
    setCamera((previous) => ({ ...previous, status: 'requesting', message: null }));
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCamera({
        status: 'error',
        message: 'This browser cannot access cameras here. Open the page over HTTPS or localhost.',
        deviceId: null,
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoCaptureOptions(requestedId),
        audio: false,
      });
      if (token !== videoTokenRef.current || releasedRef.current) {
        stream.getTracks().forEach((track) => stopTrack(track));
        return;
      }
      const track = stream.getVideoTracks()[0];
      if (!track) {
        stream.getTracks().forEach((item) => stopTrack(item));
        throw new DOMException('No video track was provided', 'NotFoundError');
      }
      stopTrack(videoTrackRef.current);
      videoTrackRef.current = track;
      const actualId = cleanDeviceId(track.getSettings().deviceId) ?? cleanDeviceId(requestedId) ?? null;
      track.addEventListener('ended', () => {
        if (token !== videoTokenRef.current || releasedRef.current) return;
        setCamera({
          status: 'missing',
          message: 'The camera disconnected. Reconnect it or pick another device.',
          deviceId: null,
        });
        setPreviewStream(null);
      });
      setPreviewStream(new MediaStream([track]));
      setCamera({ status: 'ready', message: null, deviceId: actualId });
      if (actualId) updateSelection({ cameraId: actualId });
      void refresh();
    } catch (error) {
      if (token !== videoTokenRef.current || releasedRef.current) return;
      const issue = describeCaptureError(error, 'camera');
      if (hadTrack) {
        if (previousId) updateSelection({ cameraId: previousId });
        setCamera((previous) => ({ ...previous, status: 'ready', message: issue.message }));
      } else {
        setCamera({ status: issue.status, message: issue.message, deviceId: null });
        setPreviewStream(null);
      }
    }
  };

  const stopAll = useCallback((updateState: boolean) => {
    audioTokenRef.current += 1;
    videoTokenRef.current += 1;
    stopMeterLoop();
    stopTrack(audioTrackRef.current);
    stopTrack(videoTrackRef.current);
    audioTrackRef.current = null;
    videoTrackRef.current = null;
    closeAudioContext();
    if (updateState) {
      setPreviewStream(null);
      setMicLevel(0);
    }
    // Keep this stable helper self-contained; refs hold every resource.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    releasedRef.current = false;
    void startAudio(selectionRef.current.microphoneId, undefined);
    void startVideo(selectionRef.current.cameraId, undefined);
    return () => {
      releasedRef.current = true;
      startedRef.current = false;
      stopAll(false);
    };
    // The haircheck opens once on mount; device picks are applied imperatively.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectMic = useCallback(
    (deviceId: string) => {
      const previous = selectionRef.current.microphoneId;
      if (!deviceId || deviceId === previous) return;
      updateSelection({ microphoneId: deviceId });
      void startAudio(deviceId, previous);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [updateSelection],
  );

  const selectCamera = useCallback(
    (deviceId: string) => {
      const previous = selectionRef.current.cameraId;
      if (!deviceId || deviceId === previous) return;
      updateSelection({ cameraId: deviceId });
      void startVideo(deviceId, previous);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [updateSelection],
  );

  const selectSpeaker = useCallback(
    (deviceId: string) => {
      if (!deviceId) return;
      updateSelection({ speakerId: deviceId });
    },
    [updateSelection],
  );

  const retry = useCallback(() => {
    void startAudio(selectionRef.current.microphoneId, undefined);
    void startVideo(selectionRef.current.cameraId, undefined);
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  const releasePreview = useCallback(() => {
    releasedRef.current = true;
    stopAll(true);
  }, [stopAll]);

  return {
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
  };
}

function traceSafeStop(track: MediaStreamTrack): void {
  try {
    track.stop();
  } catch {
    // Ignore tracks that ended while the request was in flight.
  }
}
