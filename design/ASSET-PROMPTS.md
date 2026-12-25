# Looma — Ref A (Midnight Indigo) asset prompts

Prompt sheet for any imagery the implemented Ref A design still marks TEMP.
One prompt per needed asset. Until an asset arrives, the app uses the
clearly-marked CSS placeholders described under each prompt.

## 1. Official woven-loop logo (vector source)

- **Subject:** Interlocked ribbon loop forming a horizontal infinity/knot,
  two bands weaving over and under each other (indigo `#6366F1` band,
  green `#22C55E` band), matching `design/refs/ref-logo-loop.png`.
- **Style:** Flat vector mark, rounded ribbon joins, subtle tonal shading
  only where one band passes under the other; no gradients over the whole
  mark, no text.
- **Composition:** Mark centred on a plain background with generous margin;
  loops symmetric left/right, crossing diamond negative space in the middle.
- **Light:** Flat, even; soft shading only at the weave crossings.
- **Blank UI space:** None needed — deliver as transparent-background SVG.
- **Aspect ratio:** 3:2 (wide mark), viewBox-friendly.
- **Status:** Supplied as `01-logo-woven-loop.png` (transparent PNG) and
  integrated: cropped to content in `public/logo-woven-loop.png`, used by
  `BrandMark` in `src/components/Icon.tsx` and as the favicon.

## 2. Lobby camera-preview person (TEMP placeholder)

- **Subject:** One person, head and shoulders, facing the camera with a
  relaxed neutral expression, as if on a laptop webcam.
- **Style:** Photorealistic webcam still, natural skin tones, casual dark
  top, softly blurred bright home-office background (window light on one
  side, shelf shapes out of focus).
- **Composition:** Subject centred slightly below middle; head in the upper
  third, shoulders filling the lower frame; leave calm negative space at
  the top-left for the "Camera preview" pill and bottom-left for a caption.
- **Light:** Soft daylight from camera-left, even exposure, no harsh shadow.
- **Blank UI space:** Keep the top-left corner and bottom-left corner
  visually quiet (plain wall / blurred background) for overlay pills.
- **Aspect ratio:** 16:10 landscape (lobby preview panel), subject safe
  inside a centre 4:5 crop.
- **Status:** Supplied as `02-lobby-placeholder-silhouette.jpg` and
  integrated as the lobby preview image in `src/components/Lobby.tsx`
  (`public/lobby-preview-silhouette.jpg`, caption "Preview appears once
  you join"). Alternates `02b` (dark portrait) and `02c` (daylight
  portrait) are kept unshipped in `design/asset-import/`; the silhouette
  was chosen so the pre-join panel never implies a live camera feed.
  Camera permission is still requested only after joining.

## 3. Remote/self-view tile backdrop (TEMP placeholder)

- **Subject:** Generic indoor video-call background (plain wall, soft
  window light, out-of-focus furniture shapes), no person.
- **Style:** Photorealistic, muted slate-blue/grey tones
  (`#3D465E` → `#12161D` family), low contrast so nameplates stay legible.
- **Composition:** Empty frame; subtle depth gradient darker toward the
  bottom-left (nameplate corner) and bottom-right (PiP corner).
- **Light:** Diffuse daylight, gentle vignette.
- **Blank UI space:** Whole frame is blank UI space — overlay pills
  (feed tag top-left, Muted badge top-right, nameplate bottom-left) sit on top.
- **Aspect ratio:** 16:9 (stage tile), tiles crop-fill at other ratios.
- **Status:** Supplied as `03-video-tile-backdrop.jpg` and integrated as
  the remote-tile background in `src/components/Tile.tsx`
  (`public/video-tile-backdrop.jpg`); the live `<video>` feed covers it
  as soon as frames arrive, and the camera-off initials placeholder
  covers it while the camera is off.

No stock imagery and no other illustration/icon assets are needed:
interface icons are the existing inline `Icon` set in
`src/components/Icon.tsx`.
