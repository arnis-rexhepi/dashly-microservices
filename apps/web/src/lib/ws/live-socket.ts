import type { ClientMessage, LiveEvent, ServerMessage } from '@/lib/api/types';

/**
 * One WebSocket to the notification service, shared by every screen.
 * Screens subscribe to topics such as `order:<id>`; the socket remembers them,
 * reconnects with growing pauses when the connection drops, and subscribes to
 * every remembered topic again once it is back.
 */

export type LiveStatus = 'idle' | 'connecting' | 'open' | 'reconnecting';

export type TopicListener = (event: LiveEvent, topic: string) => void;

/** The part of the browser WebSocket this class uses, so tests can pass a fake. */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
}

export interface LiveSocketOptions {
  url: string;
  /**
   * Returns an access token for the connection. `forceRefresh` is true when the
   * last attempt never opened, which usually means the server refused the token.
   */
  getToken: (forceRefresh: boolean) => Promise<string | null>;
  createSocket?: (url: string) => SocketLike;
  pingIntervalMs?: number;
  /** Pause before reconnect attempt number `attempt` (starting at 1). */
  backoff?: (attempt: number) => number;
}

const OPEN = 1;

/** 1 s, 2 s, 4 s … up to 30 s, with some randomness so clients do not reconnect in lockstep. */
export function defaultBackoff(attempt: number): number {
  const base = Math.min(30_000, 1_000 * 2 ** (attempt - 1));
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

export class LiveSocket {
  private readonly topics = new Map<string, Set<TopicListener>>();
  private readonly statusListeners = new Set<(status: LiveStatus) => void>();
  private socket: SocketLike | null = null;
  private status: LiveStatus = 'idle';
  private attempt = 0;
  private openedSinceLastAttempt = true;
  private running = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly options: Required<LiveSocketOptions>;

  constructor(options: LiveSocketOptions) {
    this.options = {
      createSocket: (url) => new WebSocket(url),
      pingIntervalMs: 25_000,
      backoff: defaultBackoff,
      ...options,
    };
  }

  getStatus(): LiveStatus {
    return this.status;
  }

  onStatus(listener: (status: LiveStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** Opens the connection. Safe to call more than once. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    this.openedSinceLastAttempt = true;
    void this.connect();
  }

  /** Closes the connection for good, for example on sign-out. */
  stop(): void {
    this.running = false;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.close(1000, 'client stopped');
    }
    this.setStatus('idle');
  }

  /**
   * Listens to a topic and returns a function that stops listening. The server is
   * told about a topic only once, however many screens listen to it.
   */
  subscribe(topic: string, listener: TopicListener): () => void {
    let listeners = this.topics.get(topic);
    if (!listeners) {
      listeners = new Set();
      this.topics.set(topic, listeners);
      this.send({ type: 'subscribe', topic });
    }
    listeners.add(listener);

    return () => {
      const current = this.topics.get(topic);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.topics.delete(topic);
        this.send({ type: 'unsubscribe', topic });
      }
    };
  }

  private async connect(): Promise<void> {
    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');
    const forceRefresh = !this.openedSinceLastAttempt;
    this.openedSinceLastAttempt = false;

    let token: string | null = null;
    try {
      token = await this.options.getToken(forceRefresh);
    } catch {
      token = null;
    }
    if (!this.running) return;
    if (!token) {
      this.scheduleReconnect();
      return;
    }

    const separator = this.options.url.includes('?') ? '&' : '?';
    let socket: SocketLike;
    try {
      socket = this.options.createSocket(
        `${this.options.url}${separator}token=${encodeURIComponent(token)}`,
      );
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      this.openedSinceLastAttempt = true;
      this.setStatus('open');
      for (const topic of this.topics.keys()) this.send({ type: 'subscribe', topic });
      this.startPing();
    };
    socket.onmessage = (message) => this.handleMessage(message.data);
    socket.onerror = () => {
      // The close handler that always follows takes care of reconnecting.
    };
    socket.onclose = () => {
      this.stopPing();
      if (this.socket === socket) this.socket = null;
      if (this.running) this.scheduleReconnect();
    };
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    if (message.type !== 'event') return;
    const listeners = this.topics.get(message.topic);
    if (!listeners) return;
    for (const listener of [...listeners]) {
      try {
        listener(message.event, message.topic);
      } catch (error) {
        // One broken screen must not stop the others from getting updates.
        console.error('Live update handler failed', error);
      }
    }
  }

  private scheduleReconnect(): void {
    this.attempt += 1;
    this.setStatus('reconnecting');
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.running) void this.connect();
    }, this.options.backoff(this.attempt));
  }

  private send(message: ClientMessage): void {
    if (this.socket && this.socket.readyState === OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => this.send({ type: 'ping' }), this.options.pingIntervalMs);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private clearTimers(): void {
    this.stopPing();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private setStatus(status: LiveStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }
}
