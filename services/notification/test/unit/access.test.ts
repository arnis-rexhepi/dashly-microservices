import { describe, expect, it } from 'vitest';
import { checkAccess } from '../../src/live/access.js';
import { FakeDirectory, IDS, users } from '../helpers.js';

const orderTopic = { kind: 'order', id: IDS.order } as const;

describe('checkAccess', () => {
  it('looks again when the order arrives a moment after the subscribe', async () => {
    const directory = new FakeDirectory();
    const late = FakeDirectory.withExampleOrder();
    setTimeout(() => {
      for (const [id, order] of late.orders) directory.orders.set(id, order);
    }, 5);

    await expect(checkAccess(users.customer, orderTopic, directory, [20])).resolves.toEqual({
      allowed: true,
    });
  });

  it('gives up with not_found after the last retry', async () => {
    await expect(
      checkAccess(users.customer, orderTopic, new FakeDirectory(), [1, 1]),
    ).resolves.toEqual({
      allowed: false,
      code: 'not_found',
    });
  });

  it('does not wait when the answer is a plain no', async () => {
    const started = Date.now();
    const decision = await checkAccess(
      users.stranger,
      orderTopic,
      FakeDirectory.withExampleOrder(),
      [5_000],
    );
    expect(decision).toEqual({ allowed: false, code: 'forbidden' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
