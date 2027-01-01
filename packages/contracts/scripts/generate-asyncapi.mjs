// Writes asyncapi.yaml at the repo root from the event schemas, so the published
// description of every message always matches what the services validate against.
// Each schema names its producer (`x-producer`) and consumers (`x-consumers`).
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document } from 'yaml';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(root, '..', '..');
const eventsDir = join(root, 'schemas', 'events');
const EXCHANGE = 'dashly.events';

// Location updates are sent many times a second and are worthless once stale, so the
// delivery service publishes them directly instead of through its outbox.
const DIRECT_EVENTS = new Set(['delivery.location_updated']);

const pascal = (type) =>
  type
    .split(/[._]/)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const channels = {};
const operations = {};
const messages = {};

const files = readdirSync(eventsDir)
  .filter((f) => f.endsWith('.json'))
  .sort();

for (const file of files) {
  const schema = readJson(join(eventsDir, file));
  const [, type, version] = /^(.+)\.v(\d+)\.json$/.exec(file);
  const name = `${pascal(type)}V${version}`;
  const routingKey = `${type}.v${version}`;
  const producer = schema['x-producer'];
  const consumers = schema['x-consumers'] ?? [];
  const channelRef = { $ref: `#/channels/${name}` };
  const messageRefs = [{ $ref: `#/channels/${name}/messages/${name}` }];

  messages[name] = {
    name: type,
    title: schema.title,
    summary: schema.description ?? '',
    contentType: 'application/json',
    tags: [{ name: schema['x-kind'] }, { name: producer }],
    payload: {
      allOf: [
        { $ref: './packages/contracts/schemas/envelope.json' },
        {
          type: 'object',
          properties: { data: { $ref: `./packages/contracts/schemas/events/${file}` } },
        },
      ],
    },
    examples: [{ name: 'example', payload: readJson(join(root, 'examples', file)) }],
  };

  channels[name] = {
    address: routingKey,
    description:
      `Routing key \`${routingKey}\` on the \`${EXCHANGE}\` topic exchange. ` +
      `Consumed by: ${consumers.join(', ') || 'nobody yet'}.`,
    messages: { [name]: { $ref: `#/components/messages/${name}` } },
    bindings: {
      amqp: {
        is: 'routingKey',
        exchange: { name: EXCHANGE, type: 'topic', durable: true, autoDelete: false, vhost: '/' },
        bindingVersion: '0.3.0',
      },
    },
  };

  operations[`${producer}Sends${pascal(type)}`] = {
    action: 'send',
    summary: DIRECT_EVENTS.has(type)
      ? `${producer} publishes ${type} (directly, without the outbox)`
      : `${producer} publishes ${type} through its transactional outbox`,
    channel: channelRef,
    messages: messageRefs,
  };

  for (const consumer of consumers) {
    // The notification service hears every event on a per-replica queue to feed its
    // WebSockets; only the events it projects or emails about also go to its durable queue.
    const summary =
      consumer === 'notification'
        ? `notification consumes ${type} on its per-replica live queue, and on \`notification.events\` when it updates a projection or sends an email`
        : `${consumer} consumes ${type} from the queue \`${consumer}.events\``;
    operations[`${consumer}Receives${pascal(type)}`] = {
      action: 'receive',
      summary,
      channel: channelRef,
      messages: messageRefs,
    };
  }
}

const doc = new Document(
  {
    asyncapi: '3.0.0',
    info: {
      title: 'Dashly events',
      version: '1.0.0',
      description:
        'Every message the Dashly services exchange over RabbitMQ. Generated from the JSON ' +
        'Schemas in packages/contracts; regenerate instead of editing by hand. See ' +
        'docs/architecture.md for retries, dead-letter queues and the outbox.',
    },
    defaultContentType: 'application/json',
    servers: {
      local: {
        host: 'localhost:5672',
        protocol: 'amqp',
        description: 'RabbitMQ from docker compose',
      },
    },
    channels,
    operations,
    components: { messages },
  },
  // YAML 1.1 rules make the writer quote strings that look like dates, so tools that
  // still read YAML 1.1 keep example timestamps as strings, as the schemas say.
  { schema: 'yaml-1.1' },
);
doc.commentBefore =
  ' Generated from packages/contracts/schemas by `pnpm contracts:generate`. Do not edit by hand.';

writeFileSync(join(repoRoot, 'asyncapi.yaml'), doc.toString({ lineWidth: 110 }));
console.log(
  `asyncapi.yaml: ${Object.keys(channels).length} channels, ${Object.keys(operations).length} operations`,
);
