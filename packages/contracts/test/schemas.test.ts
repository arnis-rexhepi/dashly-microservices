import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EVENT_TYPES, getValidator, parseRoutingKey, routingKey } from '../src/index.js';

const examplesDir = join(import.meta.dirname, '..', 'examples');
const schemasDir = join(import.meta.dirname, '..', 'schemas', 'events');

describe('event contracts', () => {
  const validator = getValidator();

  it('has a schema and an example for every event in the catalog', () => {
    const examples = readdirSync(examplesDir);
    const schemas = readdirSync(schemasDir);
    for (const type of EVENT_TYPES) {
      expect(schemas, `${type} schema`).toContain(`${type}.v1.json`);
      expect(examples, `${type} example`).toContain(`${type}.v1.json`);
    }
  });

  it.each(readdirSync(examplesDir))('example %s matches its schema', (file) => {
    const message: unknown = JSON.parse(readFileSync(join(examplesDir, file), 'utf8'));
    const result = validator.validate(message);
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('rejects a message whose data breaks the schema', () => {
    const message = JSON.parse(
      readFileSync(join(examplesDir, 'order.cancelled.v1.json'), 'utf8'),
    ) as { data: Record<string, unknown> };
    message.data.reason = 'bored';
    expect(validator.validate(message).ok).toBe(false);
  });

  it('rejects an unknown version', () => {
    const message = JSON.parse(readFileSync(join(examplesDir, 'order.paid.v1.json'), 'utf8')) as {
      version: number;
    };
    message.version = 9;
    expect(validator.validate(message)).toEqual({
      ok: false,
      errors: ['no schema for order.paid.v9'],
    });
  });

  it('builds and parses routing keys', () => {
    expect(routingKey('order.created')).toBe('order.created.v1');
    expect(parseRoutingKey('delivery.picked_up.v2')).toEqual({
      type: 'delivery.picked_up',
      version: 2,
    });
    expect(parseRoutingKey('nonsense')).toBeNull();
  });
});
