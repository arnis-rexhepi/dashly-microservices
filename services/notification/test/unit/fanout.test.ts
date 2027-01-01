import { describe, expect, it } from 'vitest';
import { LiveFanout } from '../../src/live/fanout.js';
import { Connection, Hub } from '../../src/live/hub.js';
import { KeyedThrottle } from '../../src/live/throttle.js';
import { example, FakeDirectory, IDS, users } from '../helpers.js';
import { FakeSocket } from './fake-socket.js';

function setup() {
  const hub = new Hub();
  const fanout = new LiveFanout({
    hub,
    directory: FakeDirectory.withExampleOrder(),
    adminLocationThrottle: new KeyedThrottle(60_000),
  });
  const watch = (topic: string) => {
    const socket = new FakeSocket();
    const connection = new Connection(socket, users.admin);
    hub.add(connection);
    hub.subscribe(connection, topic);
    return socket;
  };
  return { hub, fanout, watch };
}

describe('LiveFanout', () => {
  it('finds the restaurant of the order for delivery events', async () => {
    const { fanout, watch } = setup();
    const kitchen = watch(`restaurant:${IDS.restaurant}`);
    await fanout.handle(example('delivery.picked_up'));
    expect(kitchen.sent).toHaveLength(1);
    expect(kitchen.sent[0]).toMatchObject({ type: 'event', event: { type: 'delivery.picked_up' } });
  });

  it('lets courier positions through to the order but throttles them on the admin feed', async () => {
    const { fanout, watch } = setup();
    const customer = watch(`order:${IDS.order}`);
    const admin = watch('admin');

    const first = example('delivery.location_updated');
    const second = { ...first, id: '00000000-0000-4000-8000-0000000000aa' };
    await fanout.handle(first);
    await fanout.handle(second);

    expect(customer.sent).toHaveLength(2);
    expect(admin.sent).toHaveLength(1);
  });

  it('does nothing when no socket is connected', async () => {
    const { fanout } = setup();
    expect(await fanout.handle(example('order.paid'))).toBe(0);
  });
});
