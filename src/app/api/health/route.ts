import { NextResponse } from 'next/server';
import { handleHealth } from '@/server/handlers';
import { loadConfig } from '@/server/livekit-token';

export const dynamic = 'force-dynamic';

const RESPONSE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
} as const;

export function GET() {
  const config = loadConfig(process.env);
  const result = handleHealth(config);
  return NextResponse.json(result.body, { status: result.status, headers: RESPONSE_HEADERS });
}
