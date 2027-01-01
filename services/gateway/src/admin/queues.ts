import { isDeadLetterQueue, isRetryQueue } from '@dashly/node-kit';
import { DependencyError, getJson } from '../http-client.js';

/**
 * What a queue is for:
 * - `main`: a service's work queue (`<service>.events`);
 * - `retry`: a delay queue that sends failed messages back after a pause;
 * - `dlq`: messages that failed for good and wait for an admin;
 * - `live`: a temporary per-process queue for WebSocket fan-out.
 */
export type QueueKind = 'main' | 'retry' | 'dlq' | 'live';

/** One queue as shown on the admin screen. */
export interface QueueSummary {
  name: string;
  kind: QueueKind;
  messagesReady: number;
  messagesUnacked: number;
  consumers: number;
  /** Messages per second, averaged by RabbitMQ over its last sample window. */
  publishRate: number;
  deliverRate: number;
}

/** The fields we read from the RabbitMQ management API's queue objects. */
export interface ManagementQueue {
  name: string;
  exclusive?: boolean;
  auto_delete?: boolean;
  messages_ready?: number;
  messages_unacknowledged?: number;
  consumers?: number;
  message_stats?: {
    publish_details?: { rate?: number };
    deliver_get_details?: { rate?: number };
  };
}

/** Classifies a queue by the naming rules every service follows. */
export function queueKind(
  queue: Pick<ManagementQueue, 'name' | 'exclusive' | 'auto_delete'>,
): QueueKind {
  if (isDeadLetterQueue(queue.name)) return 'dlq';
  if (isRetryQueue(queue.name)) return 'retry';
  // Live queues are server-named, exclusive and deleted with their connection.
  if (queue.exclusive === true || queue.auto_delete === true || queue.name.startsWith('amq.gen-'))
    return 'live';
  return 'main';
}

/** Maps a management API queue to what the admin screen shows. */
export function toQueueSummary(queue: ManagementQueue): QueueSummary {
  return {
    name: queue.name,
    kind: queueKind(queue),
    messagesReady: queue.messages_ready ?? 0,
    messagesUnacked: queue.messages_unacknowledged ?? 0,
    consumers: queue.consumers ?? 0,
    publishRate: round(queue.message_stats?.publish_details?.rate ?? 0),
    deliverRate: round(queue.message_stats?.deliver_get_details?.rate ?? 0),
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The virtual host in an AMQP URL (`amqp://user:pass@host/vhost`), `/` when there is none. */
export function vhostOf(amqpUrl: string): string {
  const path = new URL(amqpUrl).pathname;
  return path.length > 1 ? decodeURIComponent(path.slice(1)) : '/';
}

/** Reads queue statistics from the RabbitMQ management HTTP API. */
export class RabbitManagementClient {
  constructor(
    private readonly options: {
      baseUrl: string;
      user: string;
      password: string;
      vhost: string;
      timeoutMs?: number;
    },
  ) {}

  /** Every queue of our virtual host, sorted by name. */
  async listQueues(): Promise<QueueSummary[]> {
    const { baseUrl, user, password, vhost } = this.options;
    const columns =
      'name,exclusive,auto_delete,messages_ready,messages_unacknowledged,consumers,message_stats';
    const url = `${baseUrl.replace(/\/+$/, '')}/api/queues/${encodeURIComponent(vhost)}?columns=${columns}`;
    const auth = Buffer.from(`${user}:${password}`).toString('base64');
    const { status, body } = await getJson(url, {
      timeoutMs: this.options.timeoutMs ?? 3_000,
      headers: { authorization: `Basic ${auth}` },
    });
    if (status !== 200 || !Array.isArray(body)) {
      throw new DependencyError(`rabbitmq management api answered ${status}`);
    }
    return (body as ManagementQueue[])
      .map(toQueueSummary)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}
