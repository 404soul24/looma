export interface DeviceOption {
  deviceId: string;
  label: string;
}

export interface DeviceOptions {
  microphones: DeviceOption[];
  cameras: DeviceOption[];
  speakers: DeviceOption[];
}

export interface DeviceInfoLike {
  kind: string;
  deviceId: string;
  label: string;
}

export const EMPTY_DEVICE_OPTIONS: DeviceOptions = {
  microphones: [],
  cameras: [],
  speakers: [],
};

function addOption(list: DeviceOption[], option: DeviceOption): void {
  if (!option.deviceId || list.some((existing) => existing.deviceId === option.deviceId)) return;
  list.push(option);
}

/**
 * Turn the browser's flat device list into labelled per-kind options. Labels
 * are blank before permission is granted, so each kind gets a friendly fallback.
 */
export function groupDeviceOptions(devices: readonly DeviceInfoLike[]): DeviceOptions {
  const options: DeviceOptions = { microphones: [], cameras: [], speakers: [] };
  const counts = { audioinput: 0, videoinput: 0, audiooutput: 0 };

  for (const device of devices) {
    if (typeof device.deviceId !== 'string' || device.deviceId.length === 0) continue;
    const label = typeof device.label === 'string' ? device.label.trim() : '';
    if (device.kind === 'audioinput') {
      counts.audioinput += 1;
      addOption(options.microphones, {
        deviceId: device.deviceId,
        label: label || `Microphone ${counts.audioinput}`,
      });
    } else if (device.kind === 'videoinput') {
      counts.videoinput += 1;
      addOption(options.cameras, {
        deviceId: device.deviceId,
        label: label || `Camera ${counts.videoinput}`,
      });
    } else if (device.kind === 'audiooutput') {
      counts.audiooutput += 1;
      addOption(options.speakers, {
        deviceId: device.deviceId,
        label: label || `Speaker ${counts.audiooutput}`,
      });
    }
  }
  return options;
}

/** Speaker output switching relies on HTMLMediaElement.setSinkId. */
export function supportsSpeakerSelection(): boolean {
  if (typeof navigator === 'undefined' || typeof HTMLMediaElement === 'undefined') return false;
  return typeof (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId === 'function';
}

export async function enumerateDeviceOptions(): Promise<DeviceOptions> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return { ...EMPTY_DEVICE_OPTIONS };
  }
  try {
    return groupDeviceOptions(await navigator.mediaDevices.enumerateDevices());
  } catch {
    return { ...EMPTY_DEVICE_OPTIONS };
  }
}
