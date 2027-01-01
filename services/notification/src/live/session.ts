import type { AccessTokenVerifier, AuthUser, Logger } from '@dashly/node-kit';
import type { AccessDirectory } from '../projections/repository.js';
import { wsConnections } from '../metrics.js';
import { checkAccess } from './access.js';
import { Connection, type Hub, type LiveSocket } from './hub.js';
import { CloseCode, parseClientMessage, type ClientMessage, type ErrorCode } from './protocol.js';
import { TokenBucket } from './throttle.js';
import { autoTopics, formatTopic, parseTopic } from './topics.js';

/** A socket as the session sees it: the hub's view plus the events it listens to. */
export interface SessionSocket extends LiveSocket {
  on(
    event: 'message',
    listener: (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => void,
  ): unknown;
  on(event: 'close', listener: () => void): unknown;
  on(event: 'pong', listener: () => void): unknown;
}

export interface SessionLimits {
  /** Messages a client may send in a burst. */
  burst: number;
  /** Messages per second a client may send on average. */
  perSecond: number;
  /** Rate-limited messages tolerated before the socket is closed. */
  maxViolations: number;
  /** Waits before looking again for an order or restaurant that is not known yet. */
  notFoundRetryDelaysMs: readonly number[];
}

// setTimeout fires at once for delays over about 24.8 days, so long waits are split.
const MAX_TIMER_MS = 2_147_483_647;

export const DEFAULT_SESSION_LIMITS: SessionLimits = {
  burst: 20,
  perSecond: 5,
  maxViolations: 20,
  notFoundRetryDelaysMs: [250, 750, 1500],
};

export interface SessionDeps {
  hub: Hub;
  verifier: Pick<AccessTokenVerifier, 'verify'>;
  directory: AccessDirectory;
  logger: Logger;
  limits: SessionLimits;
}

/**
 * Runs the protocol for one WebSocket: checks the token, joins the user's own
 * topics, then answers subscribe, unsubscribe and ping messages. The socket is
 * closed with 4401 when the token runs out, so access ends when the token does.
 */
export class LiveSession {
  private readonly ready: Promise<Connection | null>;
  private readonly bucket: TokenBucket;
  private violations = 0;
  private closed = false;
  private expiryTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly socket: SessionSocket,
    token: string | undefined,
    private readonly deps: SessionDeps,
  ) {
    this.bucket = new TokenBucket(deps.limits.burst, deps.limits.perSecond);
    // Listeners are attached before any await so no early message is lost; each
    // message handler waits for the token check to finish first.
    socket.on('message', (data, isBinary) => void this.onMessage(data, isBinary));
    socket.on('close', () => this.onClose());
    this.ready = this.open(token);
  }

  private async open(token: string | undefined): Promise<Connection | null> {
    const { hub, verifier, directory, logger } = this.deps;
    let user: AuthUser;
    try {
      if (!token) throw new Error('missing token');
      user = await verifier.verify(token);
    } catch {
      this.socket.close(CloseCode.unauthorized, 'unauthorized');
      return null;
    }
    if (this.closed) return null;
    this.closeWhenExpired(user.expiresAt);
    // closeWhenExpired closes the socket at once for a token that had already run out.
    if (this.closed) return null;

    const connection = new Connection(this.socket, user);
    this.socket.on('pong', () => {
      connection.alive = true;
    });
    hub.add(connection);
    wsConnections.set(hub.size);

    // The token carries the email, which helps when `user.registered` was missed.
    directory
      .rememberUser(user)
      .catch((err: unknown) => logger.warn({ err }, 'could not remember user'));

    try {
      const owned = user.role === 'restaurant' ? await directory.restaurantsOwnedBy(user.id) : [];
      if (this.closed) return null;
      for (const topic of autoTopics(user, owned)) {
        if (hub.subscribe(connection, topic) === 'subscribed')
          connection.send({ type: 'subscribed', topic });
      }
    } catch (err) {
      // Live updates still work for topics the client subscribes to by itself.
      logger.warn({ err, userId: user.id }, 'could not auto-subscribe');
    }
    return connection;
  }

  /** Closes the socket with 4401 once the token has run out; the client then gets a fresh one. */
  private closeWhenExpired(expiresAt: Date): void {
    const remaining = expiresAt.getTime() - Date.now();
    if (remaining <= 0) {
      this.socket.close(CloseCode.unauthorized, 'token expired');
      // Stop sending events at once instead of waiting for the close handshake.
      this.onClose();
      return;
    }
    this.expiryTimer = setTimeout(
      () => this.closeWhenExpired(expiresAt),
      Math.min(remaining, MAX_TIMER_MS),
    );
    // An open socket keeps the process busy anyway; the timer alone should not.
    this.expiryTimer.unref();
  }

  private onClose(): void {
    this.closed = true;
    clearTimeout(this.expiryTimer);
    void this.ready.then((connection) => {
      if (!connection) return;
      this.deps.hub.remove(connection);
      wsConnections.set(this.deps.hub.size);
    });
  }

  private async onMessage(data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean): Promise<void> {
    const connection = await this.ready;
    if (!connection || this.closed) return;

    if (!this.bucket.take()) {
      this.violations += 1;
      if (this.violations > this.deps.limits.maxViolations) {
        this.socket.close(CloseCode.policyViolation, 'too many messages');
      } else {
        this.sendError(connection, 'rate_limited', 'You are sending messages too fast. Slow down.');
      }
      return;
    }

    const message = isBinary ? null : parseClientMessage(toText(data));
    if (!message) {
      this.sendError(connection, 'invalid_message', 'Send JSON: subscribe, unsubscribe or ping.');
      return;
    }

    try {
      await this.dispatch(connection, message);
    } catch (err) {
      this.deps.logger.error({ err, userId: connection.user.id }, 'live message failed');
      this.sendError(connection, 'internal_error', 'Something went wrong on our side. Try again.');
    }
  }

  private async dispatch(connection: Connection, message: ClientMessage): Promise<void> {
    switch (message.type) {
      case 'ping':
        connection.send({ type: 'pong' });
        return;
      case 'unsubscribe': {
        const topic = parseTopic(message.topic);
        if (topic) this.deps.hub.unsubscribe(connection, formatTopic(topic));
        return;
      }
      case 'subscribe':
        await this.subscribe(connection, message.topic);
        return;
    }
  }

  private async subscribe(connection: Connection, raw: string): Promise<void> {
    const { hub, directory, limits } = this.deps;
    const topic = parseTopic(raw);
    if (!topic) {
      this.sendError(connection, 'invalid_topic', 'Unknown topic.', raw);
      return;
    }
    const name = formatTopic(topic);
    if (connection.topics.has(name)) {
      connection.send({ type: 'subscribed', topic: name });
      return;
    }

    const decision = await checkAccess(
      connection.user,
      topic,
      directory,
      limits.notFoundRetryDelaysMs,
    );
    if (this.closed) return;
    if (!decision.allowed) {
      const text =
        decision.code === 'not_found' ? 'This does not exist.' : 'You do not have access to this.';
      this.sendError(connection, decision.code, text, name);
      return;
    }

    const result = hub.subscribe(connection, name);
    if (result === 'too_many_topics') {
      this.sendError(connection, 'too_many_topics', 'Unsubscribe from something first.', name);
      return;
    }
    connection.send({ type: 'subscribed', topic: name });
  }

  private sendError(
    connection: Connection,
    code: ErrorCode,
    message: string,
    topic?: string,
  ): void {
    connection.send({ type: 'error', code, message, ...(topic ? { topic } : {}) });
  }
}

function toText(data: Buffer | ArrayBuffer | Buffer[]): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}
