import { describe, expect, it } from 'vitest';
import {
  autoTopics,
  canSubscribe,
  formatTopic,
  parseTopic,
  type OrderFacts,
} from '../../src/live/topics.js';
import { IDS, users } from '../helpers.js';

const order: OrderFacts = {
  customerId: IDS.customer,
  restaurantId: IDS.restaurant,
  courierId: IDS.courier,
  restaurantOwnerId: IDS.owner,
};

describe('parseTopic', () => {
  it('reads every kind of topic', () => {
    expect(parseTopic(`order:${IDS.order}`)).toEqual({ kind: 'order', id: IDS.order });
    expect(parseTopic(`restaurant:${IDS.restaurant}`)).toEqual({
      kind: 'restaurant',
      id: IDS.restaurant,
    });
    expect(parseTopic(`courier:${IDS.courier}`)).toEqual({ kind: 'courier', id: IDS.courier });
    expect(parseTopic(`user:${IDS.customer}`)).toEqual({ kind: 'user', id: IDS.customer });
    expect(parseTopic('admin')).toEqual({ kind: 'admin' });
  });

  it('lowercases ids so the same topic always has one name', () => {
    const topic = parseTopic(`order:${IDS.order.toUpperCase()}`);
    expect(topic && formatTopic(topic)).toBe(`order:${IDS.order}`);
  });

  it.each([
    '',
    'order',
    'order:',
    'order:123',
    'orders:' + IDS.order,
    'admin:x',
    `order:${IDS.order}:x`,
    '*',
  ])('rejects %j', (raw) => {
    expect(parseTopic(raw)).toBeNull();
  });
});

describe('canSubscribe', () => {
  const orderTopic = { kind: 'order', id: IDS.order } as const;

  it('lets the customer, the restaurant owner and the assigned courier watch an order', () => {
    expect(canSubscribe(users.customer, orderTopic, { order })).toEqual({ allowed: true });
    expect(canSubscribe(users.owner, orderTopic, { order })).toEqual({ allowed: true });
    expect(canSubscribe(users.courier, orderTopic, { order })).toEqual({ allowed: true });
  });

  it('keeps everyone else away from an order', () => {
    expect(canSubscribe(users.stranger, orderTopic, { order })).toEqual({
      allowed: false,
      code: 'forbidden',
    });
    // A courier who is not assigned, and a user whose id matches but whose role does not.
    const otherCourier = { ...users.courier, id: IDS.stranger };
    expect(canSubscribe(otherCourier, orderTopic, { order })).toMatchObject({ allowed: false });
    const customerPosingAsCourier = { ...users.stranger, id: IDS.courier };
    expect(canSubscribe(customerPosingAsCourier, orderTopic, { order })).toMatchObject({
      allowed: false,
    });
  });

  it("refuses a restaurant user when the owner of the order's restaurant is unknown", () => {
    const unknownOwner = { ...order, restaurantOwnerId: null };
    expect(canSubscribe(users.owner, orderTopic, { order: unknownOwner })).toEqual({
      allowed: false,
      code: 'forbidden',
    });
  });

  it('answers not_found for an order it does not know, except to admins', () => {
    expect(canSubscribe(users.customer, orderTopic, { order: null })).toEqual({
      allowed: false,
      code: 'not_found',
    });
    expect(canSubscribe(users.admin, orderTopic, { order: null })).toEqual({ allowed: true });
  });

  it('lets only the owner and admins watch a restaurant', () => {
    const topic = { kind: 'restaurant', id: IDS.restaurant } as const;
    expect(canSubscribe(users.owner, topic, { restaurantOwnerId: IDS.owner })).toEqual({
      allowed: true,
    });
    expect(canSubscribe(users.admin, topic)).toEqual({ allowed: true });
    const otherOwner = { ...users.owner, id: IDS.stranger };
    expect(canSubscribe(otherOwner, topic, { restaurantOwnerId: IDS.owner })).toEqual({
      allowed: false,
      code: 'forbidden',
    });
    expect(canSubscribe(users.customer, topic, { restaurantOwnerId: IDS.owner })).toEqual({
      allowed: false,
      code: 'forbidden',
    });
    expect(canSubscribe(users.owner, topic, { restaurantOwnerId: null })).toEqual({
      allowed: false,
      code: 'not_found',
    });
  });

  it('lets only that courier and admins watch a courier feed', () => {
    const topic = { kind: 'courier', id: IDS.courier } as const;
    expect(canSubscribe(users.courier, topic)).toEqual({ allowed: true });
    expect(canSubscribe(users.admin, topic)).toEqual({ allowed: true });
    expect(canSubscribe(users.customer, topic)).toMatchObject({ allowed: false });
    // Same id, wrong role: a courier feed is for couriers.
    expect(canSubscribe({ ...users.customer, id: IDS.courier }, topic)).toMatchObject({
      allowed: false,
    });
  });

  it('lets users watch only their own user feed', () => {
    const topic = { kind: 'user', id: IDS.customer } as const;
    expect(canSubscribe(users.customer, topic)).toEqual({ allowed: true });
    expect(canSubscribe(users.stranger, topic)).toMatchObject({ allowed: false });
    expect(canSubscribe(users.admin, topic)).toEqual({ allowed: true });
  });

  it('keeps the admin feed for admins', () => {
    expect(canSubscribe(users.admin, { kind: 'admin' })).toEqual({ allowed: true });
    for (const user of [users.customer, users.owner, users.courier]) {
      expect(canSubscribe(user, { kind: 'admin' })).toEqual({ allowed: false, code: 'forbidden' });
    }
  });
});

describe('autoTopics', () => {
  it('gives each role its own feeds', () => {
    expect(autoTopics(users.customer)).toEqual([`user:${IDS.customer}`]);
    expect(autoTopics(users.courier)).toEqual([`user:${IDS.courier}`, `courier:${IDS.courier}`]);
    expect(autoTopics(users.owner, [IDS.restaurant])).toEqual([
      `user:${IDS.owner}`,
      `restaurant:${IDS.restaurant}`,
    ]);
    expect(autoTopics(users.owner, [])).toEqual([`user:${IDS.owner}`]);
    expect(autoTopics(users.admin)).toEqual([`user:${IDS.admin}`, 'admin']);
  });

  it('ignores restaurants for roles that cannot own one', () => {
    expect(autoTopics(users.customer, [IDS.restaurant])).toEqual([`user:${IDS.customer}`]);
  });
});
