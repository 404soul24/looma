import type { SVGProps } from 'react';
import Image from 'next/image';

export type IconName =
  | 'mic'
  | 'micOff'
  | 'video'
  | 'videoOff'
  | 'screenShare'
  | 'leave'
  | 'link'
  | 'check'
  | 'users'
  | 'arrowRight'
  | 'alert'
  | 'close'
  | 'chat'
  | 'smilePlus'
  | 'hand'
  | 'send'
  | 'chevronDown'
  | 'volume'
  | 'settings'
  | 'info'
  | 'waveform'
  | 'keyboard';

interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number;
}

/** Inline icon set: one 24px grid, 1.75 stroke, round caps and joins. */
export function Icon({ name, size = 22, ...rest }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {name === 'mic' && (
        <>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
          <path d="M12 17.5V21" />
          <path d="M8.5 21h7" />
        </>
      )}
      {name === 'micOff' && (
        <>
          <path d="M3 3l18 18" />
          <path d="M9 9v2a3 3 0 0 0 5.12 2.12" />
          <path d="M15 9.34V6a3 3 0 0 0-5.68-1.36" />
          <path d="M5.5 11a6.5 6.5 0 0 0 10.6 5.03" />
          <path d="M18.5 11a6.5 6.5 0 0 1-.6 2.82" />
          <path d="M12 17.5V21" />
          <path d="M8.5 21h7" />
        </>
      )}
      {name === 'video' && (
        <>
          <rect x="2.5" y="6" width="13" height="12" rx="3" />
          <path d="M15.5 10.4l5.6-3.1v9.4l-5.6-3.1" />
        </>
      )}
      {name === 'videoOff' && (
        <>
          <path d="M3 3l18 18" />
          <path d="M15.5 10.4l5.6-3.1v9.4l-2.3-1.28" />
          <path d="M13.1 6H5.5a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h7a3 3 0 0 0 2.94-2.4" />
        </>
      )}
      {name === 'screenShare' && (
        <>
          <rect x="2.5" y="4" width="19" height="12.5" rx="2" />
          <path d="M8.5 20.5h7M12 16.5v4" />
        </>
      )}
      {name === 'leave' && (
        <>
          <path d="M10.5 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4.5" />
          <path d="M14.5 8l4 4-4 4" />
          <path d="M18.5 12h-11" />
        </>
      )}
      {name === 'link' && (
        <>
          <path d="M10.2 13.3a4.6 4.6 0 0 0 6.5 0l2.1-2.1a4.6 4.6 0 0 0-6.5-6.5l-1.2 1.2" />
          <path d="M13.8 10.7a4.6 4.6 0 0 0-6.5 0l-2.1 2.1a4.6 4.6 0 0 0 6.5 6.5l1.2-1.2" />
        </>
      )}
      {name === 'check' && <path d="M4.5 12.5l5 5L19.5 6.5" />}
      {name === 'users' && (
        <>
          <circle cx="9" cy="8" r="3.2" />
          <path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0" />
          <path d="M16 5.2a3.2 3.2 0 0 1 0 6.2" />
          <path d="M17.6 14.3a6.2 6.2 0 0 1 3.6 5.2" />
        </>
      )}
      {name === 'arrowRight' && (
        <>
          <path d="M4 12h15.5" />
          <path d="M13.5 6l6 6-6 6" />
        </>
      )}
      {name === 'alert' && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.2" />
          <circle cx="12" cy="16.4" r="0.6" fill="currentColor" stroke="none" />
        </>
      )}
      {name === 'close' && (
        <>
          <path d="M6 6l12 12" />
          <path d="M18 6L6 18" />
        </>
      )}
      {name === 'chat' && <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />}
      {name === 'smilePlus' && (
        <>
          <path d="M22 11v1a10 10 0 1 1-9-10" />
          <path d="M8 14s1.5 2 4 2 4-2 4-2" />
          <path d="M9 9h.01" />
          <path d="M15 9h.01" />
          <path d="M16 5h6" />
          <path d="M19 2v6" />
        </>
      )}
      {name === 'hand' && (
        <>
          <path d="M18 11V6a2 2 0 0 0-4 0" />
          <path d="M14 10V4a2 2 0 0 0-4 0v2" />
          <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
          <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
        </>
      )}
      {name === 'send' && (
        <>
          <path d="M21.5 2.5 10.5 13.5" />
          <path d="m21.5 2.5-6.8 19-4.2-8-8-4.2z" />
        </>
      )}
      {name === 'chevronDown' && <path d="m6 9 6 6 6-6" />}
      {name === 'volume' && (
        <>
          <path d="M11 5 6.5 8.5H3v7h3.5L11 19z" />
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </>
      )}
      {name === 'settings' && (
        <>
          <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h9M17 18h3" />
          <circle cx="15" cy="6" r="2" />
          <circle cx="9" cy="12" r="2" />
          <circle cx="15" cy="18" r="2" />
        </>
      )}
      {name === 'info' && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5.5" />
          <circle cx="12" cy="7.8" r="0.7" fill="currentColor" stroke="none" />
        </>
      )}
      {name === 'waveform' && (
        <>
          <path d="M3 12h2" />
          <path d="M7 8v8" />
          <path d="M11 4.5v15" />
          <path d="M15 7v10" />
          <path d="M19 9.5v5" />
          <path d="M21.5 12h-.5" />
        </>
      )}
      {name === 'keyboard' && (
        <>
          <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
          <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9" />
        </>
      )}
    </svg>
  );
}

/** Looma mark: supplied woven-loop logo (indigo over green), cropped in public/. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <Image
      src="/logo-woven-loop.png"
      alt=""
      aria-hidden="true"
      width={size}
      height={Math.round(size * 0.766)}
      priority={size >= 30}
    />
  );
}
