import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  ROOM_SLUG_PATTERN,
  validateClientEvent,
  validateJoinInput,
} from '../shared/protocol';
import { EventLog } from './event-log';
import { issueJoinGrant, type LoomaConfig } from './livekit-token';

export interface AppDependencies {
  config: LoomaConfig;
  events?: EventLog;
  /** Directory holding the built client. Defaults to ./dist from the cwd. */
  distDir?: string;
}

function safeRoomForLog(value: unknown): string {
  return typeof value === 'string' && ROOM_SLUG_PATTERN.test(value) ? value : 'invalid';
}

function shortText(value: unknown, max = 64): string | undefined {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

export function createApp(deps: AppDependencies): express.Express {
  const { config } = deps;
  const events = deps.events ?? new EventLog(config.eventLogPath);
  const distDir = resolve(deps.distDir ?? 'dist');
  const indexHtml = resolve(distDir, 'index.html');

  const app = express();
  app.disable('x-powered-by');

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.use('/api', express.json({ limit: '16kb' }));
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'looma', livekitUrl: config.livekitUrl });
  });

  app.post('/api/token', async (req: Request, res: Response) => {
    const parsed = validateJoinInput(req.body);
    if (!parsed.ok) {
      const body = (req.body ?? {}) as Record<string, unknown>;
      events.append({
        actor: 'server',
        room: safeRoomForLog(body.room),
        type: 'token.rejected',
        detail: {
          reason: parsed.error,
          field: parsed.field,
          name: shortText(body.name, 64),
          roomInput: shortText(body.room, 64),
        },
      });
      res.status(400).json({ error: parsed.error, field: parsed.field });
      return;
    }

    try {
      const { grant } = await issueJoinGrant({ config, events, input: parsed.value });
      res.json(grant);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      console.error(`[looma] token issuance failed: ${message}`);
      events.append({
        actor: 'server',
        room: parsed.value.room,
        type: 'token.rejected',
        detail: { reason: 'issuance_failed', name: parsed.value.name },
      });
      res.status(500).json({ error: 'Could not issue a join token. Try again.' });
    }
  });

  app.post('/api/events', (req: Request, res: Response) => {
    const parsed = validateClientEvent(req.body);
    if (!parsed.ok) {
      const body = (req.body ?? {}) as Record<string, unknown>;
      events.append({
        actor: 'server',
        room: safeRoomForLog(body.room),
        type: 'event.rejected',
        detail: { reason: parsed.error, eventType: shortText(body.type, 64) },
      });
      res.status(400).json({ error: parsed.error });
      return;
    }
    events.append(parsed.value);
    res.status(204).end();
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found.' });
  });

  if (existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.includes(`${resolve(distDir, 'assets')}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
  }

  // SPA fallback: any non-API GET renders the app shell.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    if (!existsSync(indexHtml)) {
      res
        .status(503)
        .type('text/plain')
        .send('Looma client is not built. Run `pnpm build` first, or use `pnpm dev`.');
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    // The project path itself may contain a dot-directory (e.g. ~/.t3/...),
    // which `send` would otherwise treat as a hidden file and 404.
    res.sendFile(indexHtml, { dotfiles: 'allow' });
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).type('text/plain').send('Not found.');
  });

  // Malformed JSON and anything else thrown by middleware.
  app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const err = error as { status?: number; type?: string; message?: string };
    if (err?.status === 400) {
      events.append({
        actor: 'server',
        room: safeRoomForLog((req.body as Record<string, unknown> | undefined)?.room),
        type: req.originalUrl.startsWith('/api/token') ? 'token.rejected' : 'event.rejected',
        detail: { reason: 'malformed_json' },
      });
      res.status(400).json({ error: 'Request body must be valid JSON.' });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[looma] request failed: ${message}`);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
