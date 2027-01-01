import type { AuthUser } from '@dashly/node-kit';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AccessDirectory } from '../projections/repository.js';
import { canSubscribe, type AccessDecision, type Topic, type TopicFacts } from './topics.js';

/** Loads the facts needed to decide on one topic. Topics that need none load nothing. */
export async function loadFacts(topic: Topic, directory: AccessDirectory): Promise<TopicFacts> {
  switch (topic.kind) {
    case 'order':
      return { order: await directory.orderFacts(topic.id) };
    case 'restaurant':
      return { restaurantOwnerId: await directory.restaurantOwner(topic.id) };
    default:
      return {};
  }
}

/**
 * Checks whether a user may listen to a topic, loading what the projections know.
 *
 * A customer usually subscribes to `order:<id>` right after placing the order,
 * which can be a moment before `order.created` reaches this service. So when the
 * order (or restaurant) is unknown, it looks again after each delay before giving up.
 */
export async function checkAccess(
  user: AuthUser,
  topic: Topic,
  directory: AccessDirectory,
  retryDelaysMs: readonly number[],
): Promise<AccessDecision> {
  // Admins may watch anything, so there is nothing to look up.
  if (user.role === 'admin') return canSubscribe(user, topic);

  let decision = canSubscribe(user, topic, await loadFacts(topic, directory));
  for (const delay of retryDelaysMs) {
    if (decision.allowed || decision.code !== 'not_found') break;
    await sleep(delay);
    decision = canSubscribe(user, topic, await loadFacts(topic, directory));
  }
  return decision;
}
