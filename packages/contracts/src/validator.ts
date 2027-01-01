import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import type { EventEnvelope, EventType } from './catalog.js';

// ajv-formats is published as CommonJS; this keeps the default export callable under NodeNext.
const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => Ajv2020;

const schemasDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'schemas');
const BASE = 'https://schemas.dashly.dev';

/** Result of checking a message against its schema. */
export type ValidationResult<T extends EventType = EventType> =
  { ok: true; envelope: EventEnvelope<T> } | { ok: false; errors: string[] };

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

/** Compiles every schema once and checks messages against them. */
export class EventValidator {
  private readonly ajv: Ajv2020;
  private readonly envelope: ValidateFunction;
  private readonly cache = new Map<string, ValidateFunction>();

  constructor() {
    this.ajv = addFormats(new Ajv2020({ allErrors: true, strict: false }));
    this.ajv.addSchema(readJson(join(schemasDir, 'common.json')));
    for (const file of readdirSync(join(schemasDir, 'events'))) {
      if (file.endsWith('.json')) this.ajv.addSchema(readJson(join(schemasDir, 'events', file)));
    }
    this.envelope = this.ajv.compile(readJson(join(schemasDir, 'envelope.json')));
  }

  /** Validates the whole envelope and its `data` against the versioned schema. */
  validate(message: unknown): ValidationResult {
    if (!this.envelope(message)) {
      return { ok: false, errors: this.format(this.envelope) };
    }
    const env = message as EventEnvelope;
    const validateData = this.getDataValidator(env.type, env.version);
    if (!validateData) {
      return { ok: false, errors: [`no schema for ${env.type}.v${env.version}`] };
    }
    if (!validateData(env.data)) {
      return { ok: false, errors: this.format(validateData) };
    }
    return { ok: true, envelope: env };
  }

  private getDataValidator(type: string, version: number): ValidateFunction | undefined {
    const id = `${BASE}/events/${type}.v${version}.json`;
    let fn = this.cache.get(id);
    if (!fn) {
      fn = this.ajv.getSchema(id);
      if (fn) this.cache.set(id, fn);
    }
    return fn;
  }

  private format(fn: ValidateFunction): string[] {
    return (fn.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`);
  }
}

let shared: EventValidator | undefined;

/** One validator per process; compiling schemas is the expensive part. */
export function getValidator(): EventValidator {
  shared ??= new EventValidator();
  return shared;
}
