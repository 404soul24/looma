import { cn } from '@/lib/utils';
import type { DeviceOption } from '@/lib/media-devices';
import { Icon, type IconName } from './Icon';

interface DeviceSelectProps {
  id: string;
  label: string;
  icon: IconName;
  devices: DeviceOption[];
  value: string;
  placeholder: string;
  testId: string;
  onChange: (deviceId: string) => void;
  disabled?: boolean;
  note?: string;
}

/** Shared dark device dropdown used by the lobby haircheck and in-call settings. */
export function DeviceSelect({
  id,
  label,
  icon,
  devices,
  value,
  placeholder,
  testId,
  onChange,
  disabled = false,
  note,
}: DeviceSelectProps) {
  const hasOptions = devices.length > 0;
  const selected = hasOptions
    ? devices.some((device) => device.deviceId === value)
      ? value
      : devices[0]!.deviceId
    : '';

  return (
    <div
      className={cn(
        'rounded-[12px] border border-white/10 bg-[#0D1117] px-3 py-2',
        disabled && 'opacity-60',
      )}
    >
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 flex-none items-center justify-center rounded-[9px] bg-[#6366F1]/15 text-[#A5B4FC]">
          <Icon name={icon} size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <label
            htmlFor={id}
            className="block text-[8.5px] font-extrabold uppercase tracking-[0.12em] text-zinc-500"
          >
            {label}
          </label>
          <select
            id={id}
            data-testid={testId}
            value={selected}
            disabled={disabled || !hasOptions}
            onChange={(event) => onChange(event.target.value)}
            className="mt-0.5 h-6 w-full cursor-pointer appearance-none truncate bg-transparent pr-5 text-[12px] font-semibold text-zinc-100 outline-none disabled:cursor-not-allowed"
          >
            {hasOptions ? (
              devices.map((device) => (
                <option key={device.deviceId} value={device.deviceId} className="bg-[#12161E] text-zinc-100">
                  {device.label}
                </option>
              ))
            ) : (
              <option value="">{placeholder}</option>
            )}
          </select>
        </div>
        <Icon name="chevronDown" size={14} className="flex-none text-zinc-500" />
      </div>
      {note && <p className="mt-1.5 text-[10px] leading-snug text-zinc-500">{note}</p>}
    </div>
  );
}
