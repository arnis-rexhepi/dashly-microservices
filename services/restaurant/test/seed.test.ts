import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUNDLED_SEED_FILE,
  readSeedFile,
  REPO_SEED_FILE,
  resolveSeedFile,
} from '../src/seed/demo-seed.js';
import { getOpenStatus } from '../src/domain/opening-hours.js';

describe('demo data', () => {
  it('bundled copy matches the repo seed (run `pnpm seed:sync` after changing it)', () => {
    const repo = (JSON.parse(readFileSync(REPO_SEED_FILE, 'utf8')) as { restaurants: unknown })
      .restaurants;
    const bundled = (
      JSON.parse(readFileSync(BUNDLED_SEED_FILE, 'utf8')) as { restaurants: unknown }
    ).restaurants;
    expect(bundled).toEqual(repo);
  });

  it('parses all 15 restaurants with menus and valid hours', () => {
    const restaurants = readSeedFile(BUNDLED_SEED_FILE);
    expect(restaurants).toHaveLength(15);
    for (const restaurant of restaurants) {
      expect(restaurant.menu.length).toBeGreaterThan(0);
      expect(() => getOpenStatus(restaurant.openingHours, new Date())).not.toThrow();
    }
  });

  it('prefers SEED_FILE, then the repo file, and skips a missing explicit file', () => {
    expect(resolveSeedFile(BUNDLED_SEED_FILE)).toBe(BUNDLED_SEED_FILE);
    expect(resolveSeedFile()).toBe(REPO_SEED_FILE);
    expect(resolveSeedFile('/does/not/exist.json')).toBeUndefined();
  });
});
