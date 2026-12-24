import { randomBytes } from 'node:crypto';
import { AccessToken, RoomConfiguration } from 'livekit-server-sdk';
import {
  TOKEN_TTL_SECONDS,
  type JoinGrant,
  type JoinInput,
} from '../shared/protocol';
import type { EventLog } from './event-log';

export interface LoomaConfig {
  port: number;
  host: string;
  livekitUrl: string;
  livekitApiKey: string;
  livekitApiSecret: string;
  eventLogPath: string;
  maxParticipants: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): LoomaConfig {
  const port = parsePort(env.PORT, 3001);
  const host = env.HOST?.trim() || '127.0.0.1';
  const livekitUrl = env.LIVEKIT_URL?.trim() || 'ws://127.0.0.1:7880';
  if (!/^wss?:\/\//.test(livekitUrl)) {
    throw new Error('LIVEKIT_URL must start with ws:// or wss://');
  }
  const livekitApiKey = env.LIVEKIT_API_KEY?.trim() || 'devkey';
  const livekitApiSecret = env.LIVEKIT_API_SECRET?.trim() || 'secret';
  const eventLogPath = env.LOOMA_EVENT_LOG?.trim() || 'artifacts/signaling/app-events.jsonl';
  return {
    port,
    host,
    livekitUrl,
    livekitApiKey,
    livekitApiSecret,
    eventLogPath,
    maxParticipants: 2,
  };
}

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  return port;
}

export function newIdentity(): string {
  return `p_${randomBytes(8).toString('hex')}`;
}

export interface IssueTokenOptions {
  config: LoomaConfig;
  events: EventLog;
  input: JoinInput;
  /** Test seam; defaults to crypto randomness. */
  identity?: string;
}

export interface IssuedToken {
  grant: JoinGrant;
  ttlSeconds: number;
}

/**
 * Issues a scoped, short-lived join token. The display name lives in the token
 * `name` claim; the identity is opaque. Neither the JWT nor the API secret is
 * ever written to the event log or stdout.
 */
export async function issueJoinGrant(options: IssueTokenOptions): Promise<IssuedToken> {
  const { config, events, input, identity = newIdentity() } = options;

  events.append({
    actor: 'server',
    room: input.room,
    type: 'token.requested',
    detail: { name: input.name },
  });

  const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
    identity,
    name: input.name,
    ttl: TOKEN_TTL_SECONDS,
  });
  token.addGrant({
    roomJoin: true,
    room: input.room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });
  // Keep the slice to two seats per room. If a deployment's LiveKit version
  // ignores the claim, the room still works; the harness only needs two tabs.
  if (config.maxParticipants > 0) {
    token.roomConfig = new RoomConfiguration({ maxParticipants: config.maxParticipants });
  }

  const jwt = await token.toJwt();

  events.append({
    actor: identity,
    room: input.room,
    type: 'token.issued',
    detail: {
      name: input.name,
      identity,
      ttlSeconds: TOKEN_TTL_SECONDS,
      grants: {
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        maxParticipants: config.maxParticipants,
      },
    },
  });

  return {
    grant: {
      url: config.livekitUrl,
      token: jwt,
      room: input.room,
      identity,
      name: input.name,
    },
    ttlSeconds: TOKEN_TTL_SECONDS,
  };
}
