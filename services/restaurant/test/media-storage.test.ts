import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  isMediaKey,
  mediaKeyOf,
  mediaUrl,
  MEDIA_URL_PREFIX,
  newPhotoKey,
} from '../src/media/media-key.js';
import { LocalMediaStorage } from '../src/media/media-storage.js';

const RESTAURANT = '1c8f0e2b-2222-4b2b-9b2b-00000000000a';
const FILE = '9a7c1e5d-6666-4f6f-8f6f-000000000001';

describe('media keys', () => {
  it('makes a new random name under the restaurant for every photo', () => {
    const first = newPhotoKey(RESTAURANT);
    expect(first).toMatch(new RegExp(`^restaurants/${RESTAURANT}/[0-9a-f-]{36}\\.webp$`));
    expect(isMediaKey(first)).toBe(true);
    expect(newPhotoKey(RESTAURANT)).not.toBe(first);
    expect(() => newPhotoKey('../../etc')).toThrow();
  });

  it.each([
    `restaurants/${RESTAURANT}/../${FILE}.webp`,
    `restaurants/${RESTAURANT}/${FILE}.webp/..`,
    `restaurants/../../etc/passwd`,
    `/restaurants/${RESTAURANT}/${FILE}.webp`,
    `restaurants/${RESTAURANT}/${FILE}.png`,
    `restaurants/${RESTAURANT}/${FILE}.webp.tmp`,
    `restaurants/${RESTAURANT}/${FILE.toUpperCase()}.webp`,
    `restaurants/${RESTAURANT}/sub/${FILE}.webp`,
    `restaurants/${RESTAURANT}\\${FILE}.webp`,
    `restaurants/${RESTAURANT}/${FILE}.webp\0`,
    `users/${RESTAURANT}/${FILE}.webp`,
    '',
  ])('refuses %j', (key) => {
    expect(isMediaKey(key)).toBe(false);
  });

  it('finds the key behind our own URLs only', () => {
    const key = `restaurants/${RESTAURANT}/${FILE}.webp`;
    expect(mediaUrl(key)).toBe(`/api/media/${key}`);
    expect(mediaKeyOf(mediaUrl(key))).toBe(key);
    expect(mediaKeyOf('/images/restaurants/zgara-27.jpg')).toBeNull();
    expect(mediaKeyOf(`https://cdn.example.com${MEDIA_URL_PREFIX}${key}`)).toBeNull();
    expect(mediaKeyOf(`${MEDIA_URL_PREFIX}../../seed.json`)).toBeNull();
    expect(mediaKeyOf(null)).toBeNull();
  });
});

describe('LocalMediaStorage', () => {
  let root: string;
  let storage: LocalMediaStorage;
  const key = `restaurants/${RESTAURANT}/${FILE}.webp`;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dashly-media-'));
    storage = new LocalMediaStorage(root);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('saves, reads, replaces and deletes a file', async () => {
    await storage.save(key, Buffer.from('first'));
    await storage.save(key, Buffer.from('second'));
    expect((await storage.read(key))?.toString()).toBe('second');
    expect(await readFile(join(root, key), 'utf8')).toBe('second');
    // No temporary files are left behind.
    expect(await readdir(join(root, 'restaurants', RESTAURANT))).toEqual([`${FILE}.webp`]);

    await storage.delete(key);
    expect(await storage.read(key)).toBeNull();
    await expect(storage.delete(key)).resolves.toBeUndefined();
  });

  it('answers null for a file that does not exist', async () => {
    expect(await storage.read(key)).toBeNull();
  });

  it('refuses keys that are not generated photo names', async () => {
    await expect(storage.read('../outside.webp')).rejects.toThrow('invalid media key');
    await expect(storage.save('restaurants/x/y.webp', Buffer.from('x'))).rejects.toThrow(
      'invalid media key',
    );
    await expect(storage.delete(`restaurants/${RESTAURANT}/../../x.webp`)).rejects.toThrow(
      'invalid media key',
    );
  });
});
