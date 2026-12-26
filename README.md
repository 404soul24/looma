<p align="center">
  <img src="assets/icon.svg" width="96" height="96" alt="Looma logo">
</p>

<h1 align="center">Looma</h1>

<p align="center">
  <strong>A small, self-hosted video room with simultaneous screen sharing.</strong><br>
  Open a link, join from your browser, and talk — no account, no download.<br>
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
  <img src="docs/screenshots/01-lobby.png" width="900" alt="Looma lobby — enter a room code and your name to join">
</p>

<p align="center"><sub><strong>Lobby.</strong> Enter a room code and display name; camera and microphone are requested only after you join.</sub></p>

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
</table>

> Screenshots were captured from the running app using Chromium's synthetic camera and microphone (the green test pattern), so media flow is real WebRTC even though no hardware is involved. A recorded two-tab run with asserted media statistics lives in [`evidence/`](evidence/).

## Features

- **Instant rooms** — a room code in the URL (`?room=looma-demo`) prefills the lobby; joining updates the address bar and **Copy invite link** shares it.
- **Multi-person calls** — no seat cap. One remote participant fills the stage with your picture-in-picture preview; more switch to a grid.
- **Simultaneous screen sharing** — multiple participants can share at the same time without disturbing camera or audio tracks. Shares are never mirrored or cropped (`object-contain`), there is a live “N sharing” counter, and any share can be **focused/pinned** full-stage (exit with the button or `Esc`).
- **Call controls** — mute/unmute microphone, camera on/off, share/stop screen share, and leave, with accessible labels that swap state (`Mute microphone` / `Unmute microphone`, `Share screen` / `Stop sharing`, …) and controls that stay disabled until media is ready.
- **Visible remote state** — `Muted` badges when a microphone is off, and an initials + `Camera off` placeholder when a camera is off.
- **Connection awareness** — connection state, participant count, room code, copy-link feedback, and plain-language device/connection errors.
- **Readable signaling** — a compact in-app **Signaling log** panel mirrors every event the browser also appends to `artifacts/signaling/app-events.jsonl` (token issuance, joins, track publish/subscribe, mute/camera/screen changes, leaves). Secrets are never logged.
- **Hardened join path** — server-side validation, opaque participant identities (`p_<16 hex>`), and scoped, short-lived (2-hour) LiveKit grants with `roomJoin`, `canPublish`, `canSubscribe`, and `canPublishData`.

### Not included (yet)

No accounts or sign-in, invite permissions, waiting room or host controls, chat, reactions, device picker, virtual backgrounds, in-app recording, E2EE, TURN/TLS deployment config, or log retention. This is a local/evaluation slice — see [Security & production limits](#security--production-limits) before exposing it to a network.

## Quick start

### Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | `>= 22.12` | developed with Node 24 |
| pnpm | latest | developed with pnpm 12 |
| LiveKit server | `v1.14.1` | local binary in `.tools/` or Docker; `--dev` mode uses `devkey` / `secret` |
| ffmpeg + ffprobe | — | only for `pnpm record:demo` |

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
2. In the first tab open <http://127.0.0.1:3001>, enter room code `looma-demo` and name `Maya`, allow camera and microphone, and select **Join room**.
3. In a second tab open the invite link (`?room=looma-demo`), enter name `Jonah`, and join.
4. Check both tabs:
   - Each tab shows the other person large and its own mirrored preview in the corner.
   - **Mute microphone** / **Turn camera off** on one tab updates the other tab immediately (badge / placeholders). Audio continues while the camera is off.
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
- The browser connects to LiveKit with that grant and publishes camera, microphone, and (optionally) screen-share tracks. Screen tracks are kept separate from camera tracks, so sharing never disturbs them.
- Every meaningful transition — connection state, joins/leaves, track lifecycle, and requested vs. applied media changes — is mirrored to the in-app log panel and POSTed to `POST /api/events`, which appends it to the JSONL log. Actor attribution is by *subject*: events one tab observes about another participant are recorded under that participant’s identity, so each person’s timeline reads consistently across tabs.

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

Browser event types: `connection.state_changed`, `participant.joined`, `participant.left`, `track.published`, `track.unpublished`, `track.subscribed`, `track.unsubscribed`, `track.muted`, `track.unmuted`, `media.mute_requested` / `media.mute_applied` / `media.mute_failed`, `media.camera_requested` / `media.camera_applied` / `media.camera_failed`, `media.screen_requested` / `media.screen_applied` / `media.screen_failed` / `media.screen_cancelled`, `media.error`, `room.left`.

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

## Development

```sh
pnpm test        # Vitest: protocol validation, API handlers, log redaction
pnpm typecheck   # tsc --noEmit
pnpm build       # Next.js production build
pnpm dev         # development server on 127.0.0.1:3001
```

### Tech stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19 |
| Styling | Tailwind CSS v4, Inter |
| Realtime | LiveKit (`livekit-client`, `livekit-server-sdk`) |
| Language | TypeScript |
| Tests | Vitest; Playwright for the recorded demo |
| Tooling | pnpm, Docker Compose (LiveKit), ffmpeg (demo assembly) |

### Project layout

```text
src/app/layout.tsx            root layout (Inter, global styles)
src/app/page.tsx              server component: reads ?room=&name=, renders HomeClient
src/app/api/*/route.ts        /api/health, /api/token, /api/events handlers (+ JSON 404 catch-all)
src/app/globals.css           Tailwind v4 theme ("Midnight Indigo" tokens)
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
docs/screenshots/             README screenshots (captured from the running app)
evidence/                     committed snapshots of verified demo runs
design/                       design direction frames, previews, and refs
assets/icon.svg               app icon / favicon
```

## Security & production limits

This slice uses LiveKit’s `--dev` mode and plain local HTTP, and is meant for local use and evaluation. Before putting anything like it in front of real users:

- **Credentials** — `devkey` / `secret` are public defaults. Use your own LiveKit API key and secret (via `.env` or environment) and a real `livekit.yaml`; never expose the API secret to the browser.
- **Join authorization** — `POST /api/token` issues a token to any caller that can reach it, with no login, invite check, or rate limit. Add authentication and per-room/per-IP limits before exposing it.
- **Event endpoint** — `POST /api/events` is unauthenticated and accepts allowlisted events for any valid room code. Treat the JSONL file as untrusted diagnostic input and add rate limiting if public.
- **Transport** — browsers need HTTPS for camera/microphone outside `localhost`, and LiveKit needs `wss://` plus a TURN server (and open `7881/tcp` and `7882/udp`, or a TURN/TLS deployment) for networks that block direct media. None of that is configured here.
- **Scale and lifecycle** — single-node LiveKit, no recording/E2EE/moderation/retention policy, and an unbounded append-only log with an in-memory log panel.

## License

No license file is included yet; treat the source as all-rights-reserved until one is added.
