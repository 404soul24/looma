import type { SVGProps } from 'react';

export type IconName =
  | 'mic'
  | 'micOff'
  | 'video'
  | 'videoOff'
  | 'leave'
  | 'link'
  | 'check'
  | 'users'
  | 'arrowRight'
  | 'alert'
  | 'close';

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
    </svg>
  );
}

/** Looma mark: two overlapping lenses, the second one in the accent. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="15.5" cy="20" r="11.25" stroke="currentColor" strokeWidth="2.2" />
      <circle cx="24.5" cy="20" r="11.25" stroke="var(--accent)" strokeWidth="2.2" />
      <circle cx="20" cy="20" r="2.6" fill="currentColor" />
    </svg>
  );
}
