import type { EventEnvelope, EventMap } from '@dashly/contracts';
import { wsEventsPushed } from '../metrics.js';
import type { AccessDirectory } from '../projections/repository.js';
import type { Hub } from './hub.js';
import { orderIdToLookUp, toLiveEvent, topicsForEvent } from './routing.js';
import type { KeyedThrottle } from './throttle.js';
import { ADMIN_TOPIC } from './topics.js';

export interface FanoutDeps {
  hub: Hub;
  directory: Pick<AccessDirectory, 'orderRouting'>;
  /** Limits courier positions on the admin feed. */
  adminLocationThrottle: KeyedThrottle;
}

/**
 * Pushes each event from the bus to the sockets on this replica that listen to
 * one of its topics. Every replica runs one, fed by its own live queue.
 */
export class LiveFanout {
  constructor(private readonly deps: FanoutDeps) {}

  /** Routes one event and returns how many sockets received it. */
  async handle(envelope: EventEnvelope): Promise<number> {
    const { hub, directory, adminLocationThrottle } = this.deps;
    // Nobody connected to this replica: skip the lookups entirely.
    if (hub.size === 0) return 0;

    const orderId = orderIdToLookUp(envelope);
    const order = orderId ? await directory.orderRouting(orderId) : null;
    let topics = topicsForEvent(envelope, order);

    if (envelope.type === 'delivery.location_updated') {
      const { courierId } = envelope.data as EventMap['delivery.location_updated'];
      if (!adminLocationThrottle.allow(courierId))
        topics = topics.filter((topic) => topic !== ADMIN_TOPIC);
    }

    const event = toLiveEvent(envelope);
    let delivered = 0;
    for (const topic of topics) delivered += hub.publish(topic, event);
    if (delivered > 0) wsEventsPushed.inc({ type: envelope.type }, delivered);
    return delivered;
  }
}
