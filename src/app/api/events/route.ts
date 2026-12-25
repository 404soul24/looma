import { NextResponse } from 'next/server';
import { EventLog } from '@/server/event-log';
import { handleEventsPost, handleMalformedJson } from '@/server/handlers';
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
    const result = handleMalformedJson(events, 'events');
    return NextResponse.json(result.body, { status: result.status, headers: RESPONSE_HEADERS });
  }

  const result = handleEventsPost(events, body);
  if (result.status === 204) {
    return new NextResponse(null, { status: 204, headers: RESPONSE_HEADERS });
  }
  return NextResponse.json(result.body, { status: result.status, headers: RESPONSE_HEADERS });
}
