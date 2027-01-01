import type { AuthUser } from '@dashly/node-kit';
import type { ServerMessage } from './protocol.js';
import type { LiveEvent } from './routing.js';

/** The few socket features the hub needs; the `ws` WebSocket satisfies it. */
export interface LiveSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  ping(): void;
}

const OPEN = 1;

export interface HubLimits {
  /** Topics one socket may hold, auto-subscribed ones included. */
  maxTopicsPerSocket: number;
  /** A socket with more unsent bytes than this is too slow and gets dropped. */
  maxBufferedBytes: number;
}

export const DEFAULT_LIMITS: HubLimits = {
  maxTopicsPerSocket: 50,
  maxBufferedBytes: 1024 * 1024,
};

/** One signed-in browser tab: its socket, its user and the topics it listens to. */
export class Connection {
  readonly topics = new Set<string>();
  /** Cleared on each heartbeat ping and set again by the pong. */
  alive = true;

  constructor(
    readonly socket: LiveSocket,
    readonly user: AuthUser,
  ) {}

  /** Sends a message if the socket is open. Returns true when it was written. */
  send(message: ServerMessage): boolean {
    return this.sendRaw(JSON.stringify(message));
  }

  /** Sends an already serialised message. */
  sendRaw(payload: string): boolean {
    if (this.socket.readyState !== OPEN) return false;
    this.socket.send(payload);
    return true;
  }
}

export type SubscribeResult = 'subscribed' | 'already_subscribed' | 'too_many_topics';

/**
 * Keeps track of every open connection on this replica and which topics each one
 * listens to, and pushes events to them. Knows nothing about access rules: callers
 * check permissions before calling `subscribe`.
 */
export class Hub {
  private readonly connections = new Set<Connection>();
  private readonly byTopic = new Map<string, Set<Connection>>();

  constructor(private readonly limits: HubLimits = DEFAULT_LIMITS) {}

  /** Number of open connections. */
  get size(): number {
    return this.connections.size;
  }

  add(connection: Connection): void {
    this.connections.add(connection);
  }

  /** Forgets a connection and all its subscriptions. Safe to call twice. */
  remove(connection: Connection): void {
    if (!this.connections.delete(connection)) return;
    for (const topic of connection.topics) this.detach(connection, topic);
    connection.topics.clear();
  }

  subscribe(connection: Connection, topic: string): SubscribeResult {
    if (connection.topics.has(topic)) return 'already_subscribed';
    if (connection.topics.size >= this.limits.maxTopicsPerSocket) return 'too_many_topics';
    connection.topics.add(topic);
    let members = this.byTopic.get(topic);
    if (!members) {
      members = new Set();
      this.byTopic.set(topic, members);
    }
    members.add(connection);
    return 'subscribed';
  }

  unsubscribe(connection: Connection, topic: string): void {
    if (connection.topics.delete(topic)) this.detach(connection, topic);
  }

  /** True when at least one socket on this replica listens to the topic. */
  hasSubscribers(topic: string): boolean {
    return this.byTopic.has(topic);
  }

  /**
   * Sends an event to every socket on the topic and returns how many received it.
   * The message is serialised once per topic, not once per socket. Sockets that
   * cannot keep up are dropped rather than buffering without limit.
   */
  publish(topic: string, event: LiveEvent): number {
    const members = this.byTopic.get(topic);
    if (!members) return 0;
    const payload = JSON.stringify({ type: 'event', topic, event } satisfies ServerMessage);
    let delivered = 0;
    for (const connection of members) {
      if (connection.socket.bufferedAmount > this.limits.maxBufferedBytes) {
        connection.socket.terminate();
        continue;
      }
      if (connection.sendRaw(payload)) delivered += 1;
    }
    return delivered;
  }

  /**
   * One heartbeat round: drops every socket that did not answer the previous ping
   * (a laptop that went to sleep, a dead mobile connection), then pings the rest.
   * Returns how many were dropped.
   */
  sweep(): number {
    let dropped = 0;
    for (const connection of this.connections) {
      if (!connection.alive) {
        connection.socket.terminate();
        this.remove(connection);
        dropped += 1;
        continue;
      }
      connection.alive = false;
      connection.socket.ping();
    }
    return dropped;
  }

  private detach(connection: Connection, topic: string): void {
    const members = this.byTopic.get(topic);
    if (!members) return;
    members.delete(connection);
    if (members.size === 0) this.byTopic.delete(topic);
  }
}
