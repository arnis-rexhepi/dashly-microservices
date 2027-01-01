import { describe, expect, it } from 'vitest';
import { Connection, Hub } from '../../src/live/hub.js';
import { users } from '../helpers.js';
import { FakeSocket } from './fake-socket.js';

const event = {
  id: 'e1',
  type: 'order.paid',
  occurredAt: '2026-12-21T12:00:00.000Z',
  data: { orderId: 'o1' },
};

function connect(hub: Hub) {
  const socket = new FakeSocket();
  const connection = new Connection(socket, users.customer);
  hub.add(connection);
  return { socket, connection };
}

describe('Hub', () => {
  it('pushes an event only to sockets on the topic', () => {
    const hub = new Hub();
    const a = connect(hub);
    const b = connect(hub);
    hub.subscribe(a.connection, 'order:1');

    expect(hub.publish('order:1', event)).toBe(1);
    expect(a.socket.sent).toEqual([{ type: 'event', topic: 'order:1', event }]);
    expect(b.socket.sent).toEqual([]);
  });

  it('caps the topics one socket may hold', () => {
    const hub = new Hub({ maxTopicsPerSocket: 2, maxBufferedBytes: 1024 });
    const { connection } = connect(hub);
    expect(hub.subscribe(connection, 'a')).toBe('subscribed');
    expect(hub.subscribe(connection, 'a')).toBe('already_subscribed');
    expect(hub.subscribe(connection, 'b')).toBe('subscribed');
    expect(hub.subscribe(connection, 'c')).toBe('too_many_topics');
    hub.unsubscribe(connection, 'a');
    expect(hub.subscribe(connection, 'c')).toBe('subscribed');
  });

  it('cleans up topics when a connection leaves', () => {
    const hub = new Hub();
    const { connection } = connect(hub);
    hub.subscribe(connection, 'order:1');
    hub.remove(connection);
    expect(hub.size).toBe(0);
    expect(hub.hasSubscribers('order:1')).toBe(false);
  });

  it('drops a socket that cannot keep up instead of buffering forever', () => {
    const hub = new Hub({ maxTopicsPerSocket: 50, maxBufferedBytes: 10 });
    const { socket, connection } = connect(hub);
    hub.subscribe(connection, 'order:1');
    socket.bufferedAmount = 11;
    expect(hub.publish('order:1', event)).toBe(0);
    expect(socket.terminated).toBe(true);
  });

  it('does not write to a socket that is closing', () => {
    const hub = new Hub();
    const { socket, connection } = connect(hub);
    hub.subscribe(connection, 'order:1');
    socket.readyState = 2;
    expect(hub.publish('order:1', event)).toBe(0);
  });

  it('pings live sockets and drops the ones that never answered', () => {
    const hub = new Hub();
    const answering = connect(hub);
    const silent = connect(hub);

    expect(hub.sweep()).toBe(0);
    expect(answering.socket.pings).toBe(1);
    answering.connection.alive = true; // the pong arrived

    expect(hub.sweep()).toBe(1);
    expect(silent.socket.terminated).toBe(true);
    expect(answering.socket.terminated).toBe(false);
    expect(hub.size).toBe(1);
  });
});
