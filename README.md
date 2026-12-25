<img src="assets/icon.svg" width="64" height="64" alt="">

# Looma

A small, self-hosted video room built on [LiveKit](https://livekit.io/): open a link, join from two browser tabs, and see and hear each other live, with a signaling log you can read.

This repository contains the first working slice. It is meant for local use and evaluation, not for exposure to the public internet as-is.

## What this slice does

- Lobby where each person enters a display name and room code. The room code and name are prefilled from the URL query (`?room=...&name=...`), and joining updates the URL so the address bar can be shared.
- Two browser tabs join the same LiveKit room through the self-hosted LiveKit SFU. Each tab publishes camera and microphone and shows the other person large, with its own mirrored preview in a picture-in-picture tile (switches to a grid if more than one remote participant is present).
- Mute and camera controls with accessible icon buttons whose labels swap (`Mute microphone` / `Unmute microphone`, `Turn camera off` / `Turn camera on`), plus a `Leave room` button. The mic and camera controls show `Starting microphone` / `Starting camera` and stay disabled until the first publish attempt finishes.
- Remote state is visible on the other tab: a `Muted` badge when the microphone is off, and an initials placeholder with `Camera off` when the camera is off. Audio keeps flowing while the camera is off.
- Connection state, room code, copy-invite-link feedback, participant count, and visible device/connection errors.
- A compact in-app **Signaling log** panel fed by the same events that are appended to `artifacts/signaling/app-events.jsonl`.
- Server-side input validation, opaque participant identities (`p_<16 hex>`), scoped LiveKit grants, and a two-participant room cap requested through `roomConfig.maxParticipants`.
- A recorded two-tab run (`pnpm record:demo`) that asserts live video frames and audio bytes flow in both directions, exercises mute and camera toggles, checks the logs, and assembles a side-by-side MP4.

## What it does not do yet

- No accounts, sign-in, invite permissions, or room ownership. Anyone who can reach the server can request a join token for any valid room code.
- Only two people are designed for and verified; the UI has a grid branch for more remotes, but the token requests a two-seat cap.
- No screen sharing, chat, reactions, hand raise, device picker, virtual backgrounds, in-app recording, waiting room, or host controls.
- No persistence, history, moderation, or log rotation. The event log is append-only JSONL.
- No TURN server, TLS setup, or deployment configuration for real networks. `demo.mp4` is silent (it is a visual recording; audio liveness is verified by assertions and statistics in `run-summary.json`).
- Not hardened for production (see [Production limits](#production-limits)).

## Requirements

- Node.js `>= 22.12` and pnpm (developed with Node 24 and pnpm 12).
- A LiveKit server `v1.14.1`: either the local binary at `.tools/livekit-server.exe` (`.tools/livekit-server` on macOS/Linux) or Docker. `--dev` mode uses the well-known credentials `devkey` / `secret`.
- For `pnpm record:demo` only: the `.tools` LiveKit binary (not Docker), ffmpeg and ffprobe on `PATH`, and Playwright's Chromium (`pnpm exec playwright install chromium`).

## Quick start

```sh
pnpm install
```

### 1. Start LiveKit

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

LiveKit v1.14.1 release binaries are published at <https://github.com/livekit/livekit/releases/tag/v1.14.1>; place the binary in `.tools/` to match the paths above.

### 2. Start Looma

Development mode (Next.js dev server serving the app and API on `127.0.0.1:3001` via `PORT` in `.env`):

```sh
pnpm dev
```

Open <http://127.0.0.1:3001>.

Production-style local mode (Next.js serves the built app and API on `127.0.0.1:3001`):

```sh
pnpm build
pnpm start
```

Open <http://127.0.0.1:3001>.

`pnpm dev` and `pnpm start` load `.env` if present. Copy `.env.example` to `.env` to change the defaults.

| Variable | Default | Purpose |
| --- | --- | --- |
| `LIVEKIT_URL` | `ws://127.0.0.1:7880` | WebSocket URL returned to browsers in the join grant. Must start with `ws://` or `wss://`. |
| `LIVEKIT_API_KEY` | `devkey` | LiveKit API key used to sign join tokens. |
| `LIVEKIT_API_SECRET` | `secret` | LiveKit API secret used to sign join tokens. Never logged. |
| `PORT` | `3001` | Looma app server port. |
| `HOST` | `127.0.0.1` | Looma app server bind address. |
| `LOOMA_EVENT_LOG` | `artifacts/signaling/app-events.jsonl` | JSONL signaling log path (relative to the working directory or absolute). |

## Manual two-tab run

1. Start LiveKit and Looma as above.
2. In the first tab open <http://127.0.0.1:3001>, enter room code `looma-demo` and name `Maya`, allow camera and microphone, and select **Join room**.
3. In a second tab (or a separate window) open <http://127.0.0.1:3001/?room=looma-demo>, enter name `Jonah`, allow camera and microphone, and join. The URL query prefills the room code; **Copy invite link** in the room header copies the same kind of link.
4. Check both tabs:
   - Each tab shows the other person large and its own mirrored preview in the corner.
   - On Maya's tab, **Mute microphone** turns the button into **Unmute microphone**; Jonah's tab shows a `Muted` badge on Maya's tile and the signaling log records `track.muted`.
   - **Turn camera off** swaps the button to **Turn camera on**; Jonah's tab shows an `M` initials placeholder with `Camera off`, while audio continues. Turning the camera back on restores the video.
   - **Leave room** returns that tab to the lobby (with the room and name still prefilled); the other tab sees the participant count drop and the empty-room message.
5. Listen to hear the remote audio; open DevTools → Network and watch `POST /api/events` requests and `GET /api/health`.

The server exposes:

- `GET /api/health` — `{ ok: true, service: "looma", livekitUrl }` (no secrets).
- `POST /api/token` — body `{ room, name }`; validates `room` against `^[a-z0-9][a-z0-9-]{0,47}$` and trims `name` to 1–32 characters; returns `{ url, token, room, identity, name }`. The JWT carries the display name in the `name` claim, a 2-hour TTL, and `roomJoin`, `canPublish`, `canSubscribe`, `canPublishData` grants.
- `POST /api/events` — accepts an allowlisted browser event `{ actor, room, type, detail }` and appends it to the JSONL log.
- Any other `/api/*` route: JSON `404 { "error": "Not found." }`. The lobby/room page itself is the Next.js root route (`/`), which reads the same `?room=`/`?name=` query params server-side.

## Recording the demo

```sh
pnpm record:demo
```

The harness (`scripts/record-demo.ts`) needs ports `7880` and `3001` free. It:

1. Cleans and recreates `artifacts/recording`, `artifacts/signaling`, and `artifacts/screenshots`.
2. Runs `pnpm build`, starts `.tools/livekit-server.exe --dev --bind 127.0.0.1`, and starts the built Next.js server (`next start`) on `127.0.0.1:3001` with `LOOMA_EVENT_LOG` pointing at the artifacts folder.
3. Launches headless Playwright Chromium with `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`, and `--autoplay-policy=no-user-gesture-required`, and records both 1280×800 pages as WebM.
4. Drives Maya and Jonah through the real lobby into room `looma-demo`, then asserts:
   - both tabs reach `connected`, see each other's tile and names, and got distinct `p_<hex>` identities from the server;
   - remote `<video>` elements decode frames (`videoWidth > 0`) and `RTCPeerConnection` stats show `inbound-rtp` video `framesDecoded` and audio `bytesReceived` growing across samples;
   - the remote `<audio>` element is attached to a live, unmuted track, is playing, and its `currentTime` advances;
   - toggling mute and camera on Maya's tab changes the button labels locally, shows the `Muted` badge / `Camera off` placeholder on Jonah's tab, and unfreezes the video when the camera returns; audio continues while the camera is off;
   - copy-invite-link feedback appears and matches the clipboard;
   - the in-app log panel shows the expected event types;
   - Jonah leaving returns his tab to the lobby with prefilled values and drops Maya's participant count to one;
   - `app-events.jsonl` contains token issuance in both directions, attributed participant events, remote mute/unmute and camera-off/on observations, `room.left`, no JWT or API secret, and only schema-conformant lines;
   - `livekit-server.log` shows room, participant, and track activity without secrets.
5. Closes both pages to finalize the WebMs, combines them side by side with ffmpeg into `demo.mp4` (H.264, yuv420p, 1920×600, faststart, no audio stream), extracts `poster.png`, and writes `run-summary.json`.
6. Exits non-zero if any assertion fails or the flow throws; failed assertions are listed on stderr and in the summary.

The browser uses Chromium's synthetic camera and microphone (a green test pattern and a tone), not real hardware; `run-summary.json` records this in `mediaNote`.

### Demo outputs

Artifacts are gitignored and regenerated by each run. Paths are relative to the repository root:

Committed snapshots of verified runs live in `evidence/`: the pre-redesign (Vite/Express) run at the `evidence/` root, and the current Next.js Ref A run in `evidence/after/`, both using the same file names as the table below (the MP4, poster, run summary, both logs, the event log, and all ten screenshots). `artifacts/` remains the working output folder for `pnpm record:demo`.

| File | Contents |
| --- | --- |
| `artifacts/recording/demo.mp4` | Side-by-side 1920×600 H.264 video of both tabs (silent). |
| `artifacts/recording/tab-a.webm`, `tab-b.webm` | Raw per-page recordings before scaling. |
| `artifacts/recording/poster.png` | Poster frame grabbed at 6s from `demo.mp4`. |
| `artifacts/screenshots/00-lobby.png` | Lobby before joining. |
| `artifacts/screenshots/01-connected-maya.png`, `02-connected-jonah.png` | Both tabs connected, live media flowing. |
| `artifacts/screenshots/03-muted-maya.png`, `04-muted-jonah.png` | Microphone muted in tab A and the remote `Muted` badge in tab B. |
| `artifacts/screenshots/05-camera-off-maya.png`, `06-camera-off-jonah.png` | Camera off in tab A and the remote initials placeholder in tab B. |
| `artifacts/screenshots/07-camera-back-on-maya.png`, `08-camera-back-on-jonah.png` | Video restored after turning the camera back on. |
| `artifacts/screenshots/09-after-jonah-leaves.png` | Tab A after Jonah leaves. |
| `artifacts/signaling/app-events.jsonl` | Server and browser signaling events, one JSON object per line. |
| `artifacts/signaling/livekit-server.log` | Raw LiveKit server output for the run. |
| `artifacts/signaling/app-server.log` | Looma server stdout/stderr for the run. |
| `artifacts/run-summary.json` | Timestamp, commit, environment versions, every assertion with measured values, media stats, audio/UI evidence, file paths. |

## Reading the logs

Every line in `artifacts/signaling/app-events.jsonl` has the shape:

```json
{"ts":"2026-12-24T11:40:55.980Z","actor":"p_a15d0236e0f8b7e5","room":"looma-demo","type":"media.mute_applied","detail":{"source":"microphone","enabled":false,"muted":true,"name":"Maya"}}
```

- `ts` — server timestamp in UTC ISO-8601.
- `actor` — the opaque identity of the participant the event is about, or `server` for events the server originates.
- `room` — the room code, or `invalid` for rejected requests with a bad room.
- `type` — event name (lists below).
- `detail` — event-specific fields; browser events always include `name`, the display name. JWTs and the API secret are never written.

Actor attribution is by subject, not by reporting tab: events one tab observes about the other participant (`participant.joined` for someone already present or arriving, `track.subscribed`, `track.muted`/`track.unmuted`, `participant.left`) are recorded under that remote participant's identity and display name. That way each participant's timeline reads consistently across both tabs.

Server event types: `token.requested`, `token.issued`, `token.rejected` (validation or issuance failure, with reason/field), `event.rejected` (unknown client event type, malformed payload or JSON).

Browser event types: `connection.state_changed`, `participant.joined`, `participant.left`, `track.published`, `track.unpublished`, `track.subscribed`, `track.unsubscribed`, `track.muted`, `track.unmuted`, `media.mute_requested`, `media.mute_applied`, `media.mute_failed`, `media.camera_requested`, `media.camera_applied`, `media.camera_failed`, `media.error`, `room.left`.

For media controls, `media.*_requested` is written before calling LiveKit and `*_applied` after it resolves (`enabled: false` means the microphone/camera was turned off). Leaving a room writes one `connection.state_changed` entry with `state: "disconnected"` and the disconnect `reason`. Remote observations show up as `track.muted` / `track.unmuted` with the track `source` (`microphone` or `camera`); camera off is modelled by LiveKit as muting the camera track, so it appears as `track.muted` with `source: "camera"`.

Useful checks:

```powershell
# PowerShell: last few events, one per line
Get-Content artifacts/signaling/app-events.jsonl -Tail 10

# Any accidental secrets? (should print nothing)
Select-String -Path artifacts/signaling/app-events.jsonl, artifacts/signaling/app-server.log -Pattern 'eyJ|devkey'
```

`artifacts/signaling/livekit-server.log` is raw LiveKit logging for the run and shows room, participant, and track activity for `looma-demo`; it contains no API secret or JWTs.

## Tests and build

```sh
pnpm test        # Vitest: protocol validation, API route handlers, log redaction
pnpm typecheck   # tsc --noEmit
pnpm build       # Next.js production build (typechecks and emits .next/)
```

Playwright is only used by `pnpm record:demo`. If Chromium is missing, run `pnpm exec playwright install chromium` once.

## Project layout

```text
src/app/layout.tsx            root layout (Inter, global styles)
src/app/page.tsx              server component: reads ?room=&name=, renders HomeClient
src/app/api/*/route.ts        /api/health, /api/token, /api/events handlers (+ JSON 404 catch-all)
src/app/globals.css           Tailwind v4 theme (Ref A "Midnight Indigo" tokens)
src/shared/protocol.ts        shared join/event shapes, validation, helpers
src/server/handlers.ts        framework-free API handler logic (health/token/events)
src/server/livekit-token.ts   env config and LiveKit token issuance
src/server/event-log.ts       synchronous append-only JSONL writer
src/components/HomeClient.tsx lobby <-> room phase switch
src/components/               Lobby, RoomSession, Tile, Controls, SignalLogPanel, Icon
src/components/ui/            shadcn-style Button and Input primitives
src/lib/signal-logger.ts      local log mirror + ordered POST queue
src/lib/api.ts                POST /api/token client
scripts/record-demo.ts        two-tab recorded Playwright run and assertions
tests/                        Vitest suites
design/                       Sheet direction frames, previews, refs, asset prompts
assets/icon.svg               app icon / favicon
```

## Production limits

This slice uses LiveKit's `--dev` mode and plain local HTTP. Before putting anything like it in front of real users:

- **Credentials**: `devkey` / `secret` are public defaults. Use your own LiveKit API key and secret (via `.env` or environment) and a real `livekit.yaml`; never expose the API secret to the browser.
- **Join authorization**: `POST /api/token` issues a token to any caller that can reach it, with no login, invite check, or rate limit. Add authentication and per-room/per-IP limits before exposing it.
- **Event endpoint**: `POST /api/events` is unauthenticated and accepts allowlisted events for any valid room code. Treat the JSONL file as untrusted diagnostic input and add rate limiting if public.
- **Transport**: browsers need HTTPS for camera/microphone outside `localhost`, and LiveKit needs `wss://` plus a TURN server (and open `7881/tcp` and `7882/udp`, or a TURN/TLS deployment) for networks that block direct media. None of that is configured here.
- **Scale and lifecycle**: single-node LiveKit, two seats per room requested by token claim, no recording/E2EE/moderation/retention policy, unbounded append-only log and in-memory log panel.
- **Evidence format**: `demo.mp4` has no audio track; synthetic Chromium media is used. The assertions and `run-summary.json` are the evidence for audio flow, not playback of the MP4.
