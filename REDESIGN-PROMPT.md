# Looma redesign prompt

Copy the block below into a new chat in this repo.

```text
/poteto-mode redesign Looma's interface. I don't like how it looks today. Design it in Sheet first (Sheet MCP), then implement the chosen design as a Next.js app with Tailwind CSS v4 and shadcn/ui.

Goal: a self-hosted LiveKit video room (lobby -> live room) that feels deliberately designed. Keep the whole product working: lobby join with ?room= and ?name= prefill, remote tile large with a mirrored self-preview (PiP, grid when more than one remote), mic / camera / leave controls, Muted and Camera off states on the remote side, connection status, copy invite link, signaling log panel, two-seat cap.

Design: don't take the first layout. Give me 2-3 distinct visual directions as real Sheet frames with screenshots, built from the canvas tokens and components, and covering the lobby, connected room, muted / camera-off, and second-remote grid at desktop and mobile. I'll pick one, and only then should you build. The design has to live in Sheet as editable layers, not a flattened mockup or an HTML file beside the project.

Assets: list every image, backdrop, illustration or icon the chosen direction needs in design/ASSET-PROMPTS.md - one prompt per asset with subject, style, composition, light, blank space left for UI, and aspect ratio. I'll generate the images from those prompts. Until they land, use clearly marked temporary placeholders; no stock images and no invented logo.

Build: Next.js App Router + TypeScript + Tailwind v4 + shadcn/ui, keeping the existing LiveKit setup and the /api/token, /api/events, /api/health contract and signaling log format. If the framework swap affects scripts/record-demo.ts or the build scripts, update the plumbing without weakening any assertion.

Done means: pnpm build, pnpm test and pnpm record:demo all pass on the new UI, and I can open the Sheet file and the running app and see the same design. Show me the before/after screenshots and the real command output. Let me review the directions before you touch the app.
```
