'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  EMPTY_DEVICE_OPTIONS,
  enumerateDeviceOptions,
  supportsSpeakerSelection,
  type DeviceOptions,
} from './media-devices';

/**
 * Keeps camera, microphone and speaker options fresh, including hot-plugged
 * devices. `refresh()` is exposed so permission grants can reveal labels.
 */
export function useMediaDevices() {
  const [devices, setDevices] = useState<DeviceOptions>(EMPTY_DEVICE_OPTIONS);
  const [speakerSelectionSupported, setSpeakerSelectionSupported] = useState(false);

  const refresh = useCallback(async () => {
    const next = await enumerateDeviceOptions();
    setDevices(next);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setSpeakerSelectionSupported(supportsSpeakerSelection());
    void refresh();

    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!mediaDevices?.addEventListener) {
      return () => {
        cancelled = true;
      };
    }
    const onDeviceChange = () => {
      if (!cancelled) void refresh();
    };
    mediaDevices.addEventListener('devicechange', onDeviceChange);
    return () => {
      cancelled = true;
      mediaDevices.removeEventListener('devicechange', onDeviceChange);
    };
  }, [refresh]);

  return { devices, speakerSelectionSupported, refresh };
}
