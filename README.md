<p align="center">
  <img src="assets/icon.svg" width="96" height="96" alt="Looma logo">
</p>

<h1 align="center">Looma</h1>

<p align="center">
  <strong>A small, self-hosted video room with simultaneous screen sharing.</strong><br>
  Open a link, check your camera and mic, and join from your browser — no account, no download.<br>
  Built on <a href="https://livekit.io/">LiveKit</a> with a readable signaling log.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/LiveKit-v1.14.1-0EA5E9" alt="LiveKit v1.14.1">
  <img src="https://img.shields.io/badge/TypeScript-5+-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Node-%3E%3D22.12-339933?logo=nodedotjs&logoColor=white" alt="Node >= 22.12">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#features">Features</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#api-reference">API</a> ·
  <a href="#signaling-log">Signaling log</a> ·
  <a href="#recorded-demo--verification">Demo</a> ·
  <a href="#development">Development</a>
</p>

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/01-lobby.png" width="900" alt="Looma lobby with pre-join haircheck, device pickers, camera preview and live mic meter">
</p>

<p align="center"><sub><strong>Lobby haircheck.</strong> Pick your microphone, camera and speaker, check the live camera preview and mic meter, then join with those devices. Preview tracks are released when you join.</sub></p>

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/02-two-person-call.png" alt="Two-person call with signaling log">
      <p align="center"><sub><strong>Two-person call.</strong> Remote participant large, mirrored self-preview in the corner, live signaling log alongside.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/03-muted-camera-off.png" alt="Muted badge and camera-off placeholder">
      <p align="center"><sub><strong>Mute &amp; camera off.</strong> A <em>Muted</em> badge and initials placeholder on the remote side; audio keeps flowing when the camera is off.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/04-group-grid.png" alt="Three-person call in grid layout">
      <p align="center"><sub><strong>Group calls.</strong> Any number of people can join one room; the stage switches to a grid past one remote participant.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/05-multi-screen-share.png" alt="Two people sharing their screens at the same time">
      <p align="center"><sub><strong>Simultaneous screen sharing.</strong> Several people can share at once; cameras drop to a filmstrip below the shares.</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <img src="docs/screenshots/06-screen-focus.png" alt="One shared screen focused full-stage with the others in a strip">
      <p align="center"><sub><strong>Focus a share.</strong> Pin any screen full-stage (button, double-click, or click a thumbnail); the rest stay in a strip. <code>Esc</code> exits focus.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/07-active-speaker-float.png" alt="Active speaker floated into the featured grid slot with a speaking ring">
      <p align="center"><sub><strong>Active speaker + float.</strong> Speaking rings follow the talker across tiles, including camera-off tiles; <strong>Float active speaker</strong> moves the talker into the featured slot and reorders larger grids.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/08-call-settings.png" alt="Call settings sheet with device pickers, float active speaker toggle and keyboard shortcuts">
      <p align="center"><sub><strong>Call settings.</strong> Switch microphone, camera and speaker live, toggle floating, and review keyboard shortcuts without leaving the room.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/09-ptt-noise.png" alt="Push-to-talk held with a live banner and noise suppression switch on">
      <p align="center"><sub><strong>Push-to-talk + noise switch.</strong> Hold <code>Space</code> while muted to talk; release or blur to mute again. The dock shows PTT state, key hints and the live noise-suppression switch.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/10-noise-error.png" alt="Noise suppression failure alert with the switch kept off">
      <p align="center"><sub><strong>Safe noise revert.</strong> If applying constraints fails, the switch and stored preference revert and the room explains what happened.</sub></p>
    </td>
  </tr>
</table>

> Screenshots were captured from the running app using Chromium's synthetic camera and microphone (the green test pattern), so media flow is real WebRTC even though no hardware is involved. A recorded two-tab run with asserted media statistics lives in [`evidence/`](evidence/).

## Features

- **Instant rooms** — a room code in the URL (`?room=looma-demo`) prefills the lobby; joining updates the address bar and **Copy invite link** shares it.
- **Multi-person calls** — no seat cap. One remote participant fills the stage with your picture-in-picture preview; more switch to a grid.
- **Simultaneous screen sharing** — multiple participants can share at the same time without disturbing camera or audio tracks. Shares are never mirrored or cropped (`object-contain`), there is a live “N sharing” counter, and any share can be **focused/pinned** full-stage (exit with the button or `Esc`).
- **Call controls** — mute/unmute microphone, camera on/off, share/stop screen share, noise suppression, settings, and leave, with accessible labels that swap state (`Mute microphone` / `Unmute microphone`, `Share screen` / `Stop sharing`, …) and controls that stay disabled until media is ready.
- **Pre-join haircheck + device pickers** — the lobby requests microphone and camera permission before joining and shows a live camera preview plus mic level meter. Microphone, camera and speaker pickers use `enumerateDevices` and LiveKit `switchActiveDevice` in both the lobby and in-call settings; choices carry into the room, and preview tracks are released on join. Denied permissions, missing devices and browsers without speaker selection fail with plain-language messages instead of blocking the call.
- **Active speaker + float** — LiveKit `ActiveSpeakersChanged` plus participant audio levels drive a speaking ring and mini meter across the stage, PiP, grid and filmstrip, including camera-off tiles. Muted participants are excluded so stale activity cannot ring a muted tile, and motion honors `prefers-reduced-motion`. **Float active speaker** moves the current talker into the featured slot and reorders larger grids; the default is off.
- **Keyboard shortcuts + push-to-talk** — `M` toggles the microphone, `V` toggles the camera, `H` raises or lowers a hand, and holding `Space` while muted pushes to talk with a visible banner and mic state. Shortcuts are ignored in inputs, textareas, selects and contenteditable fields, and `Space` is not hijacked when a button or link has focus. Releasing the key or blurring the window ends push-to-talk and re-mutes if PTT was the reason the mic was live.
- **Noise suppression switch** — a dock switch applies `applyConstraints` live to the microphone track. Echo cancellation and automatic gain control stay on; only noise suppression toggles. The setting is kept for the next mute/unmute and reload under `looma.callPreferences.v1`, and a failed apply reverts the switch and preference with an inline explanation.
- **Visible remote state** — `Muted` badges when a microphone is off, an initials + `Camera off` placeholder when a camera is off, and a speaking ring that remains readable on camera-off tiles. Audio keeps flowing while the camera is off.
- **Room chat** — an in-room chat drawer over the stage: ephemeral in-memory messages (cleared on leave), sender name + `HH:MM`, unread badge while closed, `Enter` sends (`Shift+Enter` ignored), `Esc` closes, 1–500 character trimmed messages. The drawer shifts the self-preview so nothing is covered.
- **Quick reactions** — a six-emoji palette (`👍 🎉 ❤️ 😂 👏 🙌`) above the dock; one tap fires a floating burst anchored to the sender's tile for everyone and closes the palette. Bursts live for ~2.4s and fall back to a static fade under `prefers-reduced-motion`.
- **Hand raise + roster** — a persistent requested-to-speak signal: toggled from the dock (`Raise hand` / gold `Lower hand`), shown as a gold **Hand raised** badge on the speaker's tile, self-preview/grid tile, and the **Roster** panel above the log. Late joiners receive a `hand.state` snapshot, so raised hands survive joining mid-meeting and clear when the person leaves.
- **Connection awareness** — connection state, participant count, room code, copy-link feedback, and plain-language device/connection errors.
- **Readable signaling** — a compact in-app **Signaling log** panel mirrors every event the browser also appends to `artifacts/signaling/app-events.jsonl` (token issuance, joins, track publish/subscribe, mute/camera/screen changes, device and noise changes, chat, reactions, hand raises/lowers, leaves). Secrets are never logged.
- **Hardened join path** — server-side validation, opaque participant identities (`p_<16 hex>`), and scoped, short-lived (2-hour) LiveKit grants with `roomJoin`, `canPublish`, `canSubscribe`, and `canPublishData`. Social features and the call controls reuse the existing grants; no token changes were needed.

### Not included (yet)

No accounts or sign-in, invite permissions, waiting room or host controls, persistent chat history, virtual backgrounds, in-app recording, E2EE, TURN/TLS deployment config, or log retention. Device choices are carried for the current session but are not saved across reloads; float and noise preferences are. This is a local/evaluation slice — see [Security & production limits](#security--production-limits) before exposing it to a network.

## Quick start

### Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | `>= 22.12` | developed with Node 24 |
| pnpm | latest | developed with pnpm 12 |
| LiveKit server | `v1.14.1` | local binary in `.tools/` or Docker; `--dev` mode uses `devkey` / `secret` |
| ffmpeg + ffprobe | — | only for `pnpm record:demo` and `pnpm record:room-social` |

### 1. Install

```sh
pnpm install
```

### 2. Start LiveKit

With the local binary (Windows):

```powershell
.\.tools\livekit-server.exe --dev --bind 127.0.0.1
```

macOS/Linux:

```sh
./.tools/livekit-server --dev --bind 127.0.0.1
```

Or with Docker (any OS):

```sh
docker compose up -d livekit
```

Release binaries for v1.14.1 are published at <https://github.com/livekit/livekit/releases/tag/v1.14.1>; place the binary in `.tools/` to match the paths above.

### 3. Start Looma

Development:

```sh
pnpm dev
```

Or production-style local mode:

```sh
pnpm build
pnpm start
```

Open <http://127.0.0.1:3001>

### Configuration

Copy `.env.example` to `.env` to override the defaults (`pnpm dev` and `pnpm start` load it automatically):

| Variable | Default | Purpose |
| --- | --- | --- |
| `LIVEKIT_URL` | `ws://127.0.0.1:7880` | WebSocket URL returned to browsers in the join grant. Must start with `ws://` or `wss://`. |
| `LIVEKIT_API_KEY` | `devkey` | LiveKit API key used to sign join tokens. |
| `LIVEKIT_API_SECRET` | `secret` | LiveKit API secret used to sign join tokens. Never logged. |
| `PORT` | `3001` | Looma app server port. |
| `HOST` | `127.0.0.1` | Looma app server bind address. |
| `LOOMA_EVENT_LOG` | `artifacts/signaling/app-events.jsonl` | JSONL signaling log path (relative to the working directory or absolute). |

### Try it with a second person

1. Start LiveKit and Looma as above.
2. In the first tab open <http://127.0.0.1:3001>, enter room code `looma-demo` and name `Maya`, and allow camera and microphone when the lobby asks. Check the preview and mic meter, pick devices if needed, and select **Join room**.
3. In a second tab open the invite link (`?room=looma-demo`), enter name `Jonah`, check haircheck, and join.
4. Check both tabs:
   - Each tab shows the other person large and its own mirrored preview in the corner.
   - **Mute microphone** / **Turn camera off** on one tab updates the other tab immediately (badge / placeholders). Audio continues while the camera is off.
   - With **Settings** open, switch microphone, camera or speaker live, toggle **Float active speaker**, and confirm the shortcut hints. Type in chat to verify `M` / `V` / `H` / `Space` stay as text while typing.
   - Hold `Space` while muted to push-to-talk, then release or blur the window to re-mute. Toggle **Noise on** in the dock and check the signaling log for `media.noise_*` events.
   - **Share screen** on both tabs shows two shares side by side with a `2 sharing` counter; focus one with its **Focus screen** button, exit with **Exit focus** or `Esc`.
   - **Leave room** returns that tab to the lobby (room and name still prefilled); the other tab's participant count drops.

## How it works

```mermaid
flowchart LR
    A[Browser tab] -->|POST /api/token| B[Looma server<br/>Next.js]
    B -->|scoped JWT grant| A
    A -->|WebRTC media + signaling| C[LiveKit SFU<br/>self-hosted]
    C --> D[Other participants]
    A -->|POST /api/events| B
    B --> E[app-events.jsonl]
    A --> F[In-app Signaling log panel]
```

- The browser asks `POST /api/token` for a join grant; the server validates the input, mints an opaque identity, signs a scoped LiveKit JWT, and returns `{ url, token, room, identity, name }`.
- Before joining, the lobby opens local microphone and camera tracks with `getUserMedia` for haircheck, feeds the mic into a Web Audio analyser for the level meter, and stops those preview tracks when the room opens its own media. Device selections are held in `HomeClient` and passed into the room.
- In the room, the browser connects to LiveKit with that grant and publishes camera, microphone, and (optionally) screen-share tracks. Screen tracks are kept separate from camera tracks, so sharing never disturbs them. Device changes call LiveKit `switchActiveDevice`; the noise switch calls `applyConstraints({ echoCancellation: true, autoGainControl: true, noiseSuppression })` on the live mic track and restores the previous state if it rejects.
- Active-speaker rings use LiveKit `ActiveSpeakersChanged` and participant audio levels, filtered against muted microphone publications. Float ordering is a pure ranking over the available tiles, so stage, PiP, grid and filmstrip all follow the same talker. Shortcuts resolve through a pure `resolveShortcut` guard that skips typing targets, focused buttons and modifier combinations; push-to-talk ends on keyup or window blur.
- Every meaningful transition — connection state, joins/leaves, track lifecycle, requested vs. applied media/device/noise changes, and social activity — is mirrored to the in-app log panel and POSTed to `POST /api/events`, which appends it to the JSONL log. Actor attribution is by *subject*: events one tab observes about another participant are recorded under that participant’s identity, so each person’s timeline reads consistently across tabs.
- Chat, reactions, and hand state travel peer-to-peer over LiveKit’s reliable data channel on topic `looma.room` (`canPublishData`). The shared protocol validates each frame (`chat`, `reaction`, `hand`, `hand.state`), derives the sender identity and name from the LiveKit participant, deduplicates message ids, caps chat history at 200 messages and takes the allowed emoji list from `REACTION_EMOJIS`. `hand.state` snapshots are sent directly to a joining participant so raised hands replay to late joiners; snapshots are never written to the log.

## API reference

| Method & path | Description |
| --- | --- |
| `GET /api/health` | `{ ok: true, service: "looma", livekitUrl }` — no secrets. |
| `POST /api/token` | Body `{ room, name }`. Validates `room` against `^[a-z0-9][a-z0-9-]{0,47}$` and trims `name` to 1–32 characters; returns `{ url, token, room, identity, name }`. The JWT carries the display name in the `name` claim, a 2-hour TTL, and `roomJoin` / `canPublish` / `canSubscribe` / `canPublishData` grants. |
| `POST /api/events` | Accepts an allowlisted browser event `{ actor, room, type, detail }` and appends it to the JSONL log. |
| anything else under `/api/*` | JSON `404 { "error": "Not found." }` |

The lobby/room page is the Next.js root route (`/`), which reads the same `?room=` / `?name=` query params server-side.

## Signaling log

Every line in `artifacts/signaling/app-events.jsonl` has the shape:

```json
{"ts":"2026-12-24T11:40:55.980Z","actor":"p_a15d0236e0f8b7e5","room":"looma-demo","type":"media.mute_applied","detail":{"source":"microphone","enabled":false,"muted":true,"name":"Maya"}}
```

- `ts` — server timestamp in UTC ISO-8601.
- `actor` — the opaque identity of the participant the event is about, or `server` for server-originated events.
- `room` — the room code, or `invalid` for rejected requests with a bad room.
- `type` — event name (below).
- `detail` — event-specific fields; browser events always include `name`. JWTs and the API secret are never written.

Server event types: `token.requested`, `token.issued`, `token.rejected`, `event.rejected`.

Browser event types: `connection.state_changed`, `participant.joined`, `participant.left`, `track.published`, `track.unpublished`, `track.subscribed`, `track.unsubscribed`, `track.muted`, `track.unmuted`, `media.mute_requested` / `media.mute_applied` / `media.mute_failed`, `media.camera_requested` / `media.camera_applied` / `media.camera_failed`, `media.screen_requested` / `media.screen_applied` / `media.screen_failed` / `media.screen_cancelled`, `media.device_requested` / `media.device_applied` / `media.device_failed`, `media.noise_requested` / `media.noise_applied` / `media.noise_failed`, `media.error`, `room.left`, and the social family `chat.message`, `reaction.sent`, `hand.raised`, `hand.lowered`. Device events carry the device kind (`audioinput`, `videoinput`, `audiooutput`); noise events carry the requested/effective `noiseSuppression` state. Social entries render in gold and are attributed to the LiveKit participant who sent them; `hand.state` snapshots are protocol-only and never logged.

For media controls, `media.*_requested` is written before calling LiveKit and `*_applied` after it resolves (`enabled: false` means the device was turned off). Dismissing the browser’s screen-picker is logged as `media.screen_cancelled`, not a failure. Camera off is modelled by LiveKit as muting the camera track, so it appears as `track.muted` with `source: "camera"`.

Quick checks:

```powershell
# PowerShell: last few events, one per line
Get-Content artifacts/signaling/app-events.jsonl -Tail 10

# Any accidental secrets? (should print nothing)
Select-String -Path artifacts/signaling/app-events.jsonl, artifacts/signaling/app-server.log -Pattern 'eyJ|devkey'
```

## Recorded demo & verification

```sh
pnpm record:demo
```

The harness (`scripts/record-demo.ts`) needs ports `7880` and `3001` free, the `.tools` LiveKit binary, ffmpeg/ffprobe on `PATH`, and Playwright’s Chromium (`pnpm exec playwright install chromium`). It builds the app, starts LiveKit and Looma, drives two Chromium pages (Maya and Jonah) through the real lobby with synthetic media, and asserts that:

- both tabs connect, see each other, and receive distinct `p_<hex>` identities;
- remote video decodes frames and `RTCPeerConnection` stats show growing `framesDecoded` and audio `bytesReceived`; the remote audio element is live, unmuted, playing, and advancing;
- mute and camera toggles change button labels locally and show the `Muted` badge / `Camera off` placeholder remotely, with audio continuing while the camera is off;
- copy-invite-link feedback matches the clipboard, the in-app log shows the expected events, and leaving returns to a prefilled lobby while the other tab’s count drops;
- `app-events.jsonl` contains both token issuances and attributed participant events with no JWT or API secret, and `livekit-server.log` shows room/participant/track activity.

Outputs land in `artifacts/` (gitignored, regenerated each run): a side-by-side `demo.mp4` (silent — audio liveness is proven by assertions, not playback), `poster.png`, ten screenshots, both logs, and `run-summary.json` with every assertion and measured value. Committed snapshots of verified runs are kept in [`evidence/`](evidence/) (pre-redesign run at the root; current Next.js run in `evidence/after/`).

### Room social verification

```sh
pnpm record:room-social
```

The social harness (`scripts/record-room-social.ts`) runs a four-join, multi-participant scenario against the production build: Maya and Jonah join, exchange chat, Jonah raises his hand and fires a 🎉 burst, Sam joins late and receives the raised-hand snapshot, Maya reacts 👍 under reduced motion, Jonah lowers his hand, and Maya leaves and rejoins with a fresh identity to prove chat is ephemeral. It asserts 62 checks, including:

- chat drawer empty state, send rules, unread badges, cross-visibility, and the signaling log mirror;
- the six-emoji allowlist, palette open/close rules, tile-anchored bursts seen by both tabs, the ~2.4s lifetime, and the reduced-motion static fade;
- hand badges on tiles, PiP/grid, and roster, late-join `hand.state` replay without extra log entries, and lower-hand sync;
- the recorded `app-events.jsonl` allowlist and attribution for `chat.message` (8), `reaction.sent` (5), `hand.raised` (2), `hand.lowered` (3), and zero `hand.state` entries;
- unchanged token requests, grants (`canPublishData` reused, TTL 7200, no `roomConfig`), and `src/server/livekit-token.ts` (`git diff` empty);
- the assembled 1920×600 `room-social.mp4` and poster.

Outputs mirror the demo layout under `artifacts/room-social/` and are committed as a verified snapshot in [`evidence/room-social/`](evidence/room-social/) (`run-summary.json`, `app-events.jsonl`, both server logs, `room-social.mp4`, `poster.png`, and 18 screenshots from the live run). The rendered design reference frames are in [`docs/design/room-social/`](docs/design/room-social/).

### Call experience verification

```sh
pnpm exec tsx scripts/verify-call-experience.ts
```

The call-experience harness (`scripts/verify-call-experience.ts`) starts LiveKit and the production build on ports `7880` and `3001`, then drives three Chromium participants with synthetic media (fake camera plus WAV audio: Maya 440 Hz, Jonah 330 Hz, Sam silent). It asserts 26 checks, including:

- lobby device lists, moving pre-join mic level, live camera preview, and preview tracks ending on join;
- lobby device choices carried into the call, live microphone and speaker switching, and zero device failures;
- speaking rings on local/remote and camera-off tiles, float defaulting off, featured reordering, and the float following the next talker;
- `M` / `V` / `H` toggles, typing isolation in chat, Space not hijacked on focused buttons, and push-to-talk hold, release and window blur;
- live noise constraints, persisted preference across mute/unmute, and a simulated `applyConstraints` failure reverting with an inline alert;
- new `media.device_*` and `media.noise_*` events logged in order.

Outputs land in `artifacts/call-experience/` (gitignored): `summary.json` with all 26 assertions, server and app logs, and six screenshots. Chromium's fake media exposes only one camera, so the in-call camera picker is verified as populated and enabled while live switching is exercised on microphone and speaker. The rendered design frames are in [`docs/design/`](docs/design/) (`01-lobby-haircheck.png`, `02-settings-float-speaker.png`, `03-dock-ptt-noise.png`).

## Development

```sh
pnpm test                 # Vitest: protocol, call controls/preferences/devices, API handlers, log redaction
pnpm typecheck            # tsc --noEmit
pnpm build                # Next.js production build
pnpm dev                  # development server on 127.0.0.1:3001
pnpm record:demo          # recorded two-tab media verification
pnpm record:room-social   # recorded chat/reactions/hand-raise verification
pnpm exec tsx scripts/verify-call-experience.ts  # three-participant call-experience verification
```

### Tech stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19 |
| Styling | Tailwind CSS v4, Inter |
| Realtime | LiveKit (`livekit-client`, `livekit-server-sdk`) |
| Language | TypeScript |
| Tests | Vitest; Playwright for recorded and verification runs |
| Tooling | pnpm, Docker Compose (LiveKit), ffmpeg (demo assembly) |

### Project layout

```text
src/app/layout.tsx            root layout (Inter, metadata, favicon)
src/app/page.tsx              server component: reads ?room=&name=, renders HomeClient
src/app/api/*/route.ts        /api/health, /api/token, /api/events handlers (+ JSON 404 catch-all)
src/app/globals.css           Tailwind v4 theme ("Midnight Indigo" tokens), speaking rings, PTT/key hints
src/shared/protocol.ts        shared join/event shapes, validation, social data protocol, helpers
src/server/handlers.ts        framework-free API handler logic (health/token/events)
src/server/livekit-token.ts   env config and LiveKit token issuance (unchanged by social/call features)
src/server/event-log.ts       synchronous append-only JSONL writer
src/components/HomeClient.tsx lobby <-> room phase switch and device-selection state
src/components/               Lobby, RoomSession, Tile, Controls, CallSettingsSheet, DeviceSelect, SignalLogPanel, ChatDrawer, Roster, Reactions, Icon
src/components/ui/            shadcn-style Button and Input primitives
src/lib/signal-logger.ts      local log mirror + ordered POST queue
src/lib/api.ts                POST /api/token client
src/lib/call-controls.ts      pure shortcut resolution, speaker ranking and float ordering
src/lib/media-devices.ts      device grouping, labels and speaker-support detection
src/lib/media-preferences.ts  persisted float/noise preferences and capture constraints
src/lib/use-haircheck.ts      lobby device capture, preview tracks, mic meter and cleanup
src/lib/use-media-devices.ts  device enumeration and live device-change subscription
scripts/record-demo.ts        two-tab recorded Playwright run and assertions
scripts/record-room-social.ts multi-participant chat/reaction/hand-raise verification run
scripts/verify-call-experience.ts three-participant call-controls verification run
tests/                        Vitest suites (protocol, server, call experience)
docs/screenshots/             README screenshots (captured from the running app)
docs/design/                  rendered Sheet design frames, including call-experience frames
evidence/                     committed snapshots of verified runs (after/, room-social/)
design/                       design direction frames, previews, and refs
assets/icon.svg               Looma logo used in the README
public/favicon.svg            favicon served by the app (copy of assets/icon.svg)
```

## Security & production limits

This slice uses LiveKit’s `--dev` mode and plain local HTTP, and is meant for local use and evaluation. Before putting anything like it in front of real users:

- **Credentials** — `devkey` / `secret` are public defaults. Use your own LiveKit API key and secret (via `.env` or environment) and a real `livekit.yaml`; never expose the API secret to the browser.
- **Join authorization** — `POST /api/token` issues a token to any caller that can reach it, with no login, invite check, or rate limit. Add authentication and per-room/per-IP limits before exposing it.
- **Event endpoint** — `POST /api/events` is unauthenticated and accepts allowlisted events for any valid room code. Treat the JSONL file as untrusted diagnostic input and add rate limiting if public.
- **Transport** — browsers need HTTPS for camera/microphone outside `localhost`, and LiveKit needs `wss://` plus a TURN server (and open `7881/tcp` and `7882/udp`, or a TURN/TLS deployment) for networks that block direct media. None of that is configured here.
- **Scale and lifecycle** — single-node LiveKit, no recording/E2EE/moderation/retention policy, and an unbounded append-only log with an in-memory log panel.

## License

[MIT](LICENSE) © 2026-2027 Anass Bafakir.
