import { NextResponse } from 'next/server';
import { EventLog } from '@/server/event-log';
import { handleMalformedJson, handleTokenPost } from '@/server/handlers';
import { loadConfig } from '@/server/livekit-token';

export const dynamic = 'force-dynamic';

const RESPONSE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
} as const;

export async function POST(request: Request) {
  const config = loadConfig(process.env);
  const events = new EventLog(config.eventLogPath);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    const result = handleMalformedJson(events, 'token');
    return NextResponse.json(result.body, { status: result.status, headers: RESPONSE_HEADERS });
  }

  const result = await handleTokenPost(config, events, body);
  return NextResponse.json(result.body, { status: result.status, headers: RESPONSE_HEADERS });
}
