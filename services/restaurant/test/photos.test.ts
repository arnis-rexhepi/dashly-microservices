import { Readable } from 'node:stream';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mediaKeyOf } from '../src/media/media-key.js';
import { createTestApp, type TestApp } from './support/app.js';
import { IDS } from './support/fakes.js';

// The search document is rebuilt with SQL; the fake database has no tables.
vi.mock('../src/db/search-document.js', () => ({ refreshSearchDocument: () => Promise.resolve() }));

let t: TestApp;
beforeEach(async () => {
  await t?.app.close();
  t = await createTestApp();
});
afterAll(async () => {
  await t.app.close();
});

let cover: Buffer;
let dish: Buffer;
beforeAll(async () => {
  const image = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: '#e8412c' } });
  cover = await image(1200, 800).jpeg().toBuffer();
  dish = await image(600, 600).png().toBuffer();
});

const PHOTO_URL = new RegExp(`^/api/media/restaurants/${IDS.restaurantA}/[0-9a-f-]{36}\\.webp$`);

interface Body {
  imageUrl: string | null;
  error: { code: string; fields?: Record<string, string> };
  [key: string]: unknown;
}

async function upload(url: string, bytes: Buffer, options: { user?: string; type?: string } = {}) {
  const response = await t.app.inject({
    method: 'POST',
    url,
    headers: {
      ...(options.user !== undefined ? { authorization: `Bearer ${options.user}` } : {}),
      'content-type': options.type ?? 'image/jpeg',
    },
    payload: bytes,
  });
  return { status: response.statusCode, body: response.json<Body>() };
}

async function remove(url: string, user = 'owner-a') {
  const response = await t.app.inject({
    method: 'DELETE',
    url,
    headers: { authorization: `Bearer ${user}` },
  });
  return { status: response.statusCode, body: response.json<Body>() };
}

/** The stored file behind an image URL. */
function storedFile(url: string | null | undefined): Buffer | undefined {
  const key = mediaKeyOf(url);
  return key ? t.media.files.get(key) : undefined;
}

describe('cover photo', () => {
  it('stores the upload as WebP and returns the restaurant with its new photo', async () => {
    const { status, body } = await upload('/partner/restaurant/photo', cover, { user: 'owner-a' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ id: IDS.restaurantA, slug: 'qebaptore-a' });
    expect(body.menu).toBeDefined();
    expect(body.imageUrl).toMatch(PHOTO_URL);
    expect(t.restaurants.rows.get(IDS.restaurantA)?.imageUrl).toBe(body.imageUrl);

    const stored = storedFile(body.imageUrl);
    expect(await sharp(stored).metadata()).toMatchObject({
      format: 'webp',
      width: 1200,
      height: 750,
    });
  });

  it('deletes the photo it replaces, and the photo itself when removed', async () => {
    const first = await upload('/partner/restaurant/photo', cover, { user: 'owner-a' });
    const second = await upload('/partner/restaurant/photo', cover, { user: 'owner-a' });
    expect(second.body.imageUrl).not.toBe(first.body.imageUrl);
    expect(storedFile(first.body.imageUrl)).toBeUndefined();
    expect(storedFile(second.body.imageUrl)).toBeDefined();

    const removed = await remove('/partner/restaurant/photo');
    expect(removed.status).toBe(200);
    expect(removed.body.imageUrl).toBeNull();
    expect(t.media.files.size).toBe(0);
  });

  it('never touches seed images', async () => {
    const seedImage = '/images/restaurants/qebaptore-te-sheshi.jpg';
    await t.restaurants.update(IDS.restaurantA, { imageUrl: seedImage });
    const deletes = vi.spyOn(t.media, 'delete');

    const { body } = await upload('/partner/restaurant/photo', cover, { user: 'owner-a' });
    expect(body.imageUrl).toMatch(PHOTO_URL);
    expect(deletes).not.toHaveBeenCalled();
  });

  it('still succeeds when the old file cannot be deleted', async () => {
    await upload('/partner/restaurant/photo', cover, { user: 'owner-a' });
    t.media.failDeletes = true;
    const { status, body } = await upload('/partner/restaurant/photo', cover, { user: 'owner-a' });
    expect(status).toBe(200);
    expect(body.imageUrl).toMatch(PHOTO_URL);
  });

  it('is only for the restaurant role, and only once a restaurant exists', async () => {
    expect((await upload('/partner/restaurant/photo', cover)).status).toBe(401);
    expect((await upload('/partner/restaurant/photo', cover, { user: 'customer' })).status).toBe(
      403,
    );
    const none = await upload('/partner/restaurant/photo', cover, { user: 'owner-none' });
    expect(none.status).toBe(404);
    expect(none.body.error.code).toBe('restaurant_not_found');
    expect(t.media.files.size).toBe(0);
  });

  it('refuses photos below 800×450', async () => {
    const { status, body } = await upload('/partner/restaurant/photo', dish, {
      user: 'owner-a',
      type: 'image/png',
    });
    expect(status).toBe(422);
    expect(body.error.code).toBe('image_too_small');
    expect(t.media.files.size).toBe(0);
  });
});

describe('upload bodies', () => {
  it('refuses image types other than JPEG, PNG and WebP with 422', async () => {
    const gif = await sharp(cover).gif().toBuffer();
    const { status, body } = await upload('/partner/restaurant/photo', gif, {
      user: 'owner-a',
      type: 'image/gif',
    });
    expect(status).toBe(422);
    expect(body.error.code).toBe('unsupported_image_type');
  });

  it('refuses a body of another type, or without a type, with 422', async () => {
    for (const type of ['application/octet-stream', 'multipart/form-data; boundary=x']) {
      const { status, body } = await upload('/partner/restaurant/photo', cover, {
        user: 'owner-a',
        type,
      });
      expect(status).toBe(422);
      expect(body.error.code).toBe('unsupported_image_type');
    }
    const untyped = await t.app.inject({
      method: 'POST',
      url: '/partner/restaurant/photo',
      headers: { authorization: 'Bearer owner-a' },
      payload: cover,
    });
    expect(untyped.statusCode).toBe(422);
    expect(untyped.json<Body>().error.code).toBe('unsupported_image_type');
  });

  it('refuses a JSON body with 422', async () => {
    const response = await t.app.inject({
      method: 'POST',
      url: '/partner/restaurant/photo',
      headers: { authorization: 'Bearer owner-a' },
      payload: { imageUrl: 'https://example.com/cat.jpg' },
    });
    expect(response.statusCode).toBe(422);
    expect(response.json<Body>().error.code).toBe('unsupported_image_type');
  });

  it('refuses a damaged file with 422', async () => {
    const broken = cover.subarray(0, 600);
    const { status, body } = await upload('/partner/restaurant/photo', broken, { user: 'owner-a' });
    expect(status).toBe(422);
    expect(body.error.code).toBe('image_unreadable');
  });

  it('refuses bodies over 8 MB with 413 payload_too_large', async () => {
    const big = Buffer.alloc(8 * 1024 * 1024 + 1);
    const { status, body } = await upload('/partner/restaurant/photo', big, { user: 'owner-a' });
    expect(status).toBe(413);
    expect(body.error.code).toBe('payload_too_large');
  });

  it('stops reading a body sent without a length once it passes 8 MB', async () => {
    const megabyte = Buffer.alloc(1024 * 1024);
    const response = await t.app.inject({
      method: 'POST',
      url: '/partner/restaurant/photo',
      headers: { authorization: 'Bearer owner-a', 'content-type': 'image/jpeg' },
      payload: Readable.from(Array.from({ length: 9 }, () => megabyte)),
    });
    expect(response.statusCode).toBe(413);
    expect(response.json<Body>().error.code).toBe('payload_too_large');
  });

  it('accepts raw bodies only on the upload routes', async () => {
    const response = await t.app.inject({
      method: 'PATCH',
      url: `/partner/menu/items/${IDS.itemA}`,
      headers: { authorization: 'Bearer owner-a', 'content-type': 'image/jpeg' },
      payload: cover,
    });
    expect(response.statusCode).toBe(415);
    expect(response.json<Body>().error.code).toBe('unsupported_media_type');
  });

  it('no longer takes a photo link in the profile or dish forms', async () => {
    const response = await t.app.inject({
      method: 'PATCH',
      url: `/partner/menu/items/${IDS.itemA}`,
      headers: { authorization: 'Bearer owner-a' },
      payload: { imageUrl: 'https://example.com/cat.jpg' },
    });
    expect(response.statusCode).toBe(422);
    expect(response.json<Body>().error.fields).toEqual({ imageUrl: 'is not allowed' });
  });
});

describe('dish photo', () => {
  const url = `/partner/menu/items/${IDS.itemA}/photo`;

  it('stores the upload and returns the dish with its new photo', async () => {
    const { status, body } = await upload(url, dish, { user: 'owner-a', type: 'image/png' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ id: IDS.itemA, categoryId: IDS.categoryA, available: true });
    expect(body.imageUrl).toMatch(PHOTO_URL);
    expect(await sharp(storedFile(body.imageUrl)).metadata()).toMatchObject({
      width: 600,
      height: 600,
    });
  });

  it('removes the photo', async () => {
    const uploaded = await upload(url, dish, { user: 'owner-a', type: 'image/png' });
    const { status, body } = await remove(url);
    expect(status).toBe(200);
    expect(body).toMatchObject({ id: IDS.itemA, imageUrl: null });
    expect(storedFile(uploaded.body.imageUrl)).toBeUndefined();
  });

  it("hides another restaurant's dish (404) and does no image work for it", async () => {
    const other = await upload(`/partner/menu/items/${IDS.itemB}/photo`, dish, {
      user: 'owner-a',
      type: 'image/png',
    });
    expect(other.status).toBe(404);
    expect((await remove(`/partner/menu/items/${IDS.itemB}/photo`)).status).toBe(404);
    expect((await remove('/partner/menu/items/123/photo')).status).toBe(404);
    expect(t.media.files.size).toBe(0);
    expect(t.menus.items.find((i) => i.id === IDS.itemB)?.imageUrl).toBeNull();
  });

  it('deletes the stored photo together with the dish', async () => {
    const uploaded = await upload(url, dish, { user: 'owner-a', type: 'image/png' });
    const response = await t.app.inject({
      method: 'DELETE',
      url: `/partner/menu/items/${IDS.itemA}`,
      headers: { authorization: 'Bearer owner-a' },
    });
    expect(response.statusCode).toBe(204);
    expect(storedFile(uploaded.body.imageUrl)).toBeUndefined();
  });
});

describe('serving photos', () => {
  it('serves a stored photo to anyone, cacheable for good', async () => {
    const { body } = await upload('/partner/restaurant/photo', cover, { user: 'owner-a' });
    const path = body.imageUrl!.replace(/^\/api/, '');

    const response = await t.app.inject({ method: 'GET', url: path });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/webp');
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.rawPayload.equals(storedFile(body.imageUrl)!)).toBe(true);
  });

  it.each([
    `/media/restaurants/${IDS.restaurantA}/3e0b2a4d-4444-4d4d-9d4d-0000000000ff.webp`,
    `/media/restaurants/${IDS.restaurantA}/..%2F..%2Fpackage.json`,
    `/media/restaurants/${IDS.restaurantA}/photo.webp`,
    `/media/restaurants/..%2F..%2Fetc/passwd`,
    '/media/restaurants/../../package.json',
    '/media/seed.json',
  ])('answers 404 in the shared error shape for %s', async (url) => {
    const response = await t.app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(404);
    expect(response.json<Body>().error.code).toBe('not_found');
    expect(response.headers['cache-control']).toBeUndefined();
  });
});

describe('API docs', () => {
  it('describes the upload routes with a binary body in each accepted type', async () => {
    const response = await t.app.inject({ method: 'GET', url: '/openapi.json' });
    const paths = response.json<{ paths: Record<string, Record<string, unknown>> }>().paths;
    const post = paths['/partner/restaurant/photo']?.post as {
      requestBody: { content: Record<string, { schema: unknown }> };
    };
    expect(Object.keys(post.requestBody.content).sort()).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
    expect(post.requestBody.content['image/jpeg']?.schema).toEqual({
      type: 'string',
      format: 'binary',
    });
    expect(paths['/partner/restaurant/photo']).toHaveProperty('delete');
    expect(paths['/partner/menu/items/{id}/photo']).toHaveProperty('post');
    expect(paths['/partner/menu/items/{id}/photo']).toHaveProperty('delete');
    expect(paths['/media/restaurants/{restaurantId}/{file}']).toHaveProperty('get');
  });
});
