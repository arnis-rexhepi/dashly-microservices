import { networkError, parseApiError } from '@/lib/api/errors';
import type { Session, User } from '@/lib/api/types';

export { SESSION_HINT_COOKIE } from './constants';

/**
 * Keeps the signed-in session in memory only. The access token never touches
 * localStorage, so a script injected into the page cannot steal a long-lived
 * credential; the refresh token lives in an httpOnly cookie the page cannot read.
 *
 * The auth service rotates the refresh token on every use and treats a reused
 * one as theft, revoking the whole session. So refreshing must never happen
 * twice at once with the same cookie:
 * - inside a tab, every caller shares one in-flight refresh;
 * - across tabs, a Web Lock lets only one tab refresh at a time, and the winner
 *   shares the new access token over a BroadcastChannel so the others use it
 *   instead of refreshing again.
 */

export type SessionStatus = 'loading' | 'authenticated' | 'anonymous';

export interface SessionState {
  status: SessionStatus;
  user: User | null;
}

/** Refresh this long before the access token expires. */
export const REFRESH_MARGIN_MS = 60_000;

const LOCK_NAME = 'dashly-refresh';
const CHANNEL_NAME = 'dashly-session';

type ChannelMessage =
  { type: 'session'; user: User; accessToken: string; expiresAt: number } | { type: 'signed-out' };

/** The parts of BroadcastChannel this store uses, so tests can pass a fake. */
export interface ChannelLike {
  postMessage(message: ChannelMessage): void;
  onmessage: ((event: MessageEvent<ChannelMessage>) => void) | null;
}

/** The part of the Web Locks API this store uses. */
export interface LocksLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

export interface SessionStoreDeps {
  fetch?: typeof fetch;
  now?: () => number;
  /** Whether the browser holds a session hint cookie, to skip pointless refresh calls. */
  hasSessionHint?: () => boolean;
  channel?: ChannelLike | null;
  locks?: LocksLike | null;
}

function defaultChannel(): ChannelLike | null {
  return typeof BroadcastChannel === 'undefined'
    ? null
    : (new BroadcastChannel(CHANNEL_NAME) as unknown as ChannelLike);
}

function defaultLocks(): LocksLike | null {
  if (typeof navigator === 'undefined' || !navigator.locks) return null;
  const locks = navigator.locks;
  return { request: (name, callback) => locks.request(name, callback) };
}

export class SessionStore {
  private state: SessionState = { status: 'loading', user: null };
  private accessToken: string | null = null;
  private expiresAt = 0;
  /** Goes up every time a new token arrives, from this tab or another one. */
  private tokenVersion = 0;
  private listeners = new Set<() => void>();
  private refreshing: Promise<string | null> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly channel: ChannelLike | null;
  private readonly locks: LocksLike | null;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly hasSessionHint: () => boolean;

  constructor(deps: SessionStoreDeps = {}) {
    this.fetchFn = deps.fetch ?? ((input, init) => fetch(input, init));
    this.now = deps.now ?? Date.now;
    this.hasSessionHint = deps.hasSessionHint ?? (() => true);
    this.channel = deps.channel === undefined ? defaultChannel() : deps.channel;
    this.locks = deps.locks === undefined ? defaultLocks() : deps.locks;

    if (this.channel) {
      this.channel.onmessage = (event) => this.handleChannelMessage(event.data);
    }
  }

  getState = (): SessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getAccessToken(): string | null {
    return this.accessToken;
  }

  /** A token that stays valid for at least the refresh margin, refreshing first if needed. */
  async getFreshAccessToken(): Promise<string | null> {
    if (this.hasFreshToken()) return this.accessToken;
    if (this.state.status === 'anonymous') return null;
    return this.refresh();
  }

  /** Restores the session from the refresh cookie when the app loads. */
  async restore(): Promise<void> {
    if (this.state.status !== 'loading') return;
    if (!this.hasSessionHint()) {
      this.setState({ status: 'anonymous', user: null });
      return;
    }
    await this.refresh();
  }

  /**
   * Swaps the refresh cookie for a new access token. Every caller in this tab
   * shares one request; see the class comment for how tabs take turns.
   */
  refresh(): Promise<string | null> {
    if (!this.refreshing) {
      const versionAtStart = this.tokenVersion;
      const run = () => this.refreshUnderLock(versionAtStart);
      this.refreshing = (this.locks ? this.locks.request(LOCK_NAME, run) : run()).finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  /** Stores a session returned by sign-in, sign-up or refresh and shares it with other tabs. */
  setSession(session: Session): void {
    this.applyToken(session.user, session.accessToken, this.now() + session.expiresIn * 1000);
    this.channel?.postMessage({
      type: 'session',
      user: session.user,
      accessToken: session.accessToken,
      expiresAt: this.expiresAt,
    });
  }

  async signIn(email: string, password: string): Promise<User> {
    const session = await this.post<Session>('/api/auth/login', { email, password });
    this.setSession(session);
    return session.user;
  }

  async register(input: {
    email: string;
    password: string;
    name: string;
    role: 'customer' | 'courier' | 'restaurant';
  }): Promise<User> {
    const session = await this.post<Session>('/api/auth/register', input);
    this.setSession(session);
    return session.user;
  }

  async signOut(): Promise<void> {
    try {
      await this.fetchFn('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // Still sign out locally; the cookie expires on its own.
    } finally {
      this.clear(true);
    }
  }

  /** Forgets the session locally, for example after the server revoked it. */
  clear(broadcast = false): void {
    this.accessToken = null;
    this.expiresAt = 0;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.setState({ status: 'anonymous', user: null });
    if (broadcast) this.channel?.postMessage({ type: 'signed-out' });
  }

  private hasFreshToken(): boolean {
    return Boolean(this.accessToken) && this.expiresAt - this.now() > REFRESH_MARGIN_MS;
  }

  private async refreshUnderLock(versionAtStart: number): Promise<string | null> {
    // While we waited for the lock another tab may have refreshed and sent us its token.
    if (this.tokenVersion !== versionAtStart && this.hasFreshToken()) return this.accessToken;

    try {
      const response = await this.fetchFn('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        // invalid_refresh_token and friends: the cookie is gone, so the person is signed out.
        if (response.status === 401 || response.status === 403) this.clear(true);
        else if (this.state.status === 'loading')
          this.setState({ status: 'anonymous', user: null });
        return null;
      }
      const session = (await response.json()) as Session;
      this.setSession(session);
      return session.accessToken;
    } catch {
      // Offline: keep what we have so the page can retry, but stop the loading state.
      if (this.state.status === 'loading') this.setState({ status: 'anonymous', user: null });
      return null;
    }
  }

  private handleChannelMessage(message: ChannelMessage): void {
    if (message.type === 'signed-out') {
      this.clear(false);
    } else if (message.type === 'session') {
      this.applyToken(message.user, message.accessToken, message.expiresAt);
    }
  }

  private applyToken(user: User, accessToken: string, expiresAt: number): void {
    this.accessToken = accessToken;
    this.expiresAt = expiresAt;
    this.tokenVersion += 1;
    this.setState({ status: 'authenticated', user });
    this.scheduleRefresh();
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchFn(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw networkError();
    }
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }
    if (!response.ok) {
      throw parseApiError(response.status, parsed, response.headers);
    }
    return parsed as T;
  }

  private scheduleRefresh(): void {
    if (this.timer) clearTimeout(this.timer);
    const delay = Math.max(5_000, this.expiresAt - this.now() - REFRESH_MARGIN_MS);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }

  private setState(next: SessionState): void {
    if (this.state.status === next.status && this.state.user === next.user) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}
