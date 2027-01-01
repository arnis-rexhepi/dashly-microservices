import { EVENT_TYPES, routingKey, type EventType } from '@dashly/contracts';
import { DuplicateMessageError, handleOnce, type MessageHandler } from '@dashly/node-kit';
import type { Database } from './db/client.js';
import { EMAIL_EVENTS } from './email/planner.js';
import type { EmailNotifier } from './email/notifier.js';
import { PROJECTED_EVENTS, project } from './projections/projector.js';
import { ProjectionRepository } from './projections/repository.js';

/** The durable queue shared by every replica, so each email is sent once. */
export const EVENTS_QUEUE = 'notification.events';

/** Name under which this consumer records handled messages in the inbox table. */
const INBOX_CONSUMER = 'notification.events';

const EMAIL_EVENT_SET = new Set<EventType>(EMAIL_EVENTS);

/** Routing keys the durable queue is bound to: projections and emails. */
export const EVENTS_BINDINGS: readonly string[] = [
  ...new Set<EventType>([...PROJECTED_EVENTS, ...EMAIL_EVENTS]),
].map((type) => routingKey(type));

/**
 * Every event in the contracts, for the live feed. Listing them instead of binding
 * `#` keeps unknown keys out of the sockets and lets publishers notice a mistyped
 * key: with a catch-all binding nothing would ever be reported as unroutable.
 */
export const LIVE_BINDINGS: readonly string[] = EVENT_TYPES.map((type) => routingKey(type));

/**
 * Handles one message from the durable queue in two idempotent steps:
 * 1. update the projections, once per message (inbox table);
 * 2. send the email the event calls for, once per message (email log).
 * The steps are tracked apart so a message whose email failed can be retried
 * without touching the projections again.
 */
export function createEventsHandler(db: Database, emails: EmailNotifier): MessageHandler {
  return async (message) => {
    const { envelope } = message;
    try {
      await handleOnce(db, INBOX_CONSUMER, message, (tx) =>
        project(ProjectionRepository.in(tx), envelope),
      );
    } catch (error) {
      // A repeat of a message without an email is simply done. With an email it may be
      // a retry after the email failed, so it goes on to the email step.
      if (!(error instanceof DuplicateMessageError) || !EMAIL_EVENT_SET.has(envelope.type))
        throw error;
    }
    await emails.handle(envelope);
  };
}
