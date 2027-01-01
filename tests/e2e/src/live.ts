import { WS_URL } from './api.js';

export interface LiveEvent {
  id: string;
  type: string;
  occurredAt: string;
  data: Record<string, unknown>;
}

interface ServerMessage {
  type: 'event' | 'subscribed' | 'error' | 'pong';
  topic?: string;
  event?: LiveEvent;
  code?: string;
}

/** Records every event pushed over the WebSocket for one topic. */
export class LiveFeed {
  readonly events: LiveEvent[] = [];
  private constructor(private readonly socket: WebSocket) {}

  static async open(token: string, topic: string): Promise<LiveFeed> {
    const socket = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
    const feed = new LiveFeed(socket);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No "subscribed" for ${topic}`)), 10_000);
      socket.addEventListener('error', () => reject(new Error('WebSocket failed to connect')));
      socket.addEventListener('open', () =>
        socket.send(JSON.stringify({ type: 'subscribe', topic })),
      );
      socket.addEventListener('message', (msg: MessageEvent) => {
        const parsed = JSON.parse(String(msg.data)) as ServerMessage;
        if (parsed.type === 'subscribed' && parsed.topic === topic) {
          clearTimeout(timer);
          resolve();
        } else if (parsed.type === 'error') {
          clearTimeout(timer);
          reject(new Error(`Subscribe refused: ${parsed.code}`));
        } else if (parsed.type === 'event' && parsed.topic === topic && parsed.event) {
          feed.events.push(parsed.event);
        }
      });
    });
    return feed;
  }

  types(): string[] {
    return this.events.map((e) => e.type);
  }

  close(): void {
    this.socket.close();
  }
}
