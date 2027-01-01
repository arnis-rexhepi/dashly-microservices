import { z } from 'zod';
import type { LiveEvent } from './routing.js';

/** Messages a browser may send over the socket. */
export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('subscribe'), topic: z.string().min(1).max(128) }),
  z.object({ type: z.literal('unsubscribe'), topic: z.string().min(1).max(128) }),
  z.object({ type: z.literal('ping') }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;

/** Stable error codes the frontend can switch on. */
export type ErrorCode =
  | 'invalid_message'
  | 'invalid_topic'
  | 'forbidden'
  | 'not_found'
  | 'too_many_topics'
  | 'rate_limited'
  | 'internal_error';

/** Messages the server sends. */
export type ServerMessage =
  | { type: 'event'; topic: string; event: LiveEvent }
  | { type: 'subscribed'; topic: string }
  | { type: 'error'; code: ErrorCode; message: string; topic?: string }
  | { type: 'pong' };

/** Close codes. 4401 mirrors HTTP 401 so the client knows to refresh its token. */
export const CloseCode = {
  unauthorized: 4401,
  policyViolation: 1008,
  goingAway: 1001,
} as const;

/** Parses one raw frame. Returns null when it is not valid JSON or not a known message. */
export function parseClientMessage(raw: string): ClientMessage | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = clientMessageSchema.safeParse(json);
  return result.success ? result.data : null;
}
