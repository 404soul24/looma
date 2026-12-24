import type { JoinGrant, JoinInput } from '../../shared/protocol';

export class JoinRequestError extends Error {
  readonly field?: 'room' | 'name';

  constructor(message: string, field?: 'room' | 'name') {
    super(message);
    this.name = 'JoinRequestError';
    this.field = field;
  }
}

export async function requestJoinGrant(input: JoinInput, signal?: AbortSignal): Promise<JoinGrant> {
  let response: Response;
  try {
    response = await fetch('/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new JoinRequestError('Could not reach the Looma server. Is it running?');
  }

  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const body = (data ?? {}) as { error?: unknown; field?: unknown };
    const message = typeof body.error === 'string' ? body.error : `Could not join (server returned ${response.status}).`;
    const field = body.field === 'room' || body.field === 'name' ? body.field : undefined;
    throw new JoinRequestError(message, field);
  }

  if (typeof data !== 'object' || data === null) {
    throw new JoinRequestError('The server sent an unexpected response.');
  }
  const grant = data as Partial<JoinGrant>;
  if (
    typeof grant.url !== 'string' ||
    typeof grant.token !== 'string' ||
    typeof grant.room !== 'string' ||
    typeof grant.identity !== 'string' ||
    typeof grant.name !== 'string'
  ) {
    throw new JoinRequestError('The server sent an incomplete join grant.');
  }
  return grant as JoinGrant;
}
