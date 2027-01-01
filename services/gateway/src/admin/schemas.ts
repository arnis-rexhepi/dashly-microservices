/** JSON Schemas of the admin endpoints, used for validation and the OpenAPI document. */

import { DEAD_LETTER_QUEUE_NAME } from '@dashly/node-kit';

const nullableNumber = { type: ['number', 'null'] } as const;

const status = { type: 'string', enum: ['up', 'down', 'degraded'] } as const;

const infrastructure = {
  type: 'object',
  required: ['status', 'reportedBy'],
  properties: {
    status: { type: 'string', enum: ['up', 'down', 'degraded', 'unknown'] },
    reportedBy: { type: 'array', items: { type: 'string' } },
  },
} as const;

export const systemResponse = {
  type: 'object',
  required: ['services', 'infrastructure', 'checkedAt'],
  properties: {
    services: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'status', 'latencyMs', 'version', 'checks'],
        properties: {
          name: { type: 'string' },
          status,
          latencyMs: { type: 'number' },
          version: { type: ['string', 'null'] },
          checks: {
            type: 'object',
            additionalProperties: {
              type: 'object',
              required: ['status'],
              properties: {
                status: { type: 'string', enum: ['up', 'down'] },
                latencyMs: { type: 'number' },
                error: { type: 'string' },
              },
            },
          },
        },
      },
    },
    infrastructure: {
      type: 'object',
      required: ['postgres', 'rabbitmq', 'redis'],
      properties: { postgres: infrastructure, rabbitmq: infrastructure, redis: infrastructure },
    },
    checkedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const queuesResponse = {
  type: 'array',
  items: {
    type: 'object',
    required: [
      'name',
      'kind',
      'messagesReady',
      'messagesUnacked',
      'consumers',
      'publishRate',
      'deliverRate',
    ],
    properties: {
      name: { type: 'string' },
      kind: { type: 'string', enum: ['main', 'retry', 'dlq', 'live'] },
      messagesReady: { type: 'integer' },
      messagesUnacked: { type: 'integer' },
      consumers: { type: 'integer' },
      publishRate: { type: 'number', description: 'Messages per second' },
      deliverRate: { type: 'number', description: 'Messages per second' },
    },
  },
} as const;

export const replayParams = {
  type: 'object',
  required: ['name'],
  properties: { name: { type: 'string', pattern: DEAD_LETTER_QUEUE_NAME.source, maxLength: 255 } },
} as const;

export const replayBody = {
  type: 'object',
  additionalProperties: false,
  properties: { limit: { type: 'integer', minimum: 1, maximum: 100, default: 100 } },
} as const;

export const replayResponse = {
  type: 'object',
  required: ['replayed'],
  properties: { replayed: { type: 'integer' } },
} as const;

export const metricsResponse = {
  type: 'object',
  required: [
    'services',
    'ordersLastHour',
    'compensationsLastHour',
    'dlqDepth',
    'outboxBacklog',
    'generatedAt',
  ],
  properties: {
    services: {
      type: ['array', 'null'],
      items: {
        type: 'object',
        required: ['name', 'requestsPerSecond', 'p95LatencyMs', 'errorRate', 'outboxPending'],
        properties: {
          name: { type: 'string' },
          requestsPerSecond: nullableNumber,
          p95LatencyMs: nullableNumber,
          errorRate: { ...nullableNumber, description: 'Share of 5xx responses, 0 to 1' },
          outboxPending: nullableNumber,
        },
      },
    },
    ordersLastHour: nullableNumber,
    compensationsLastHour: {
      type: ['object', 'null'],
      required: ['total', 'byReason'],
      properties: {
        total: { type: 'integer' },
        byReason: { type: 'object', additionalProperties: { type: 'integer' } },
      },
    },
    dlqDepth: nullableNumber,
    outboxBacklog: nullableNumber,
    generatedAt: { type: 'string', format: 'date-time' },
  },
} as const;
