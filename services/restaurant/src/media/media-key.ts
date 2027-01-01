import { randomUUID } from 'node:crypto';

/** Stored photos are served at this path on the gateway, so the web app can use it as is. */
export const MEDIA_URL_PREFIX = '/api/media/';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

// The only shape a stored file name can have. Checking against it (instead of
// cleaning up a path) means `..`, slashes, other folders or file types can
// never reach the disk.
const MEDIA_KEY = new RegExp(`^restaurants/${UUID}/${UUID}\\.webp$`);

/** True when `key` has the exact shape of a generated photo name. */
export function isMediaKey(key: string): boolean {
  return MEDIA_KEY.test(key);
}

/** A new, never-used name for a restaurant's photo, like `restaurants/<id>/<random>.webp`. */
export function newPhotoKey(restaurantId: string): string {
  const key = `restaurants/${restaurantId.toLowerCase()}/${randomUUID()}.webp`;
  if (!isMediaKey(key)) throw new Error(`not a restaurant id: ${restaurantId}`);
  return key;
}

/** The public URL of a stored photo. */
export function mediaUrl(key: string): string {
  return MEDIA_URL_PREFIX + key;
}

/**
 * The storage key behind an image URL, or null when the URL is not one of our
 * stored photos (for example a seed image under `/images/`).
 */
export function mediaKeyOf(url: string | null | undefined): string | null {
  if (!url?.startsWith(MEDIA_URL_PREFIX)) return null;
  const key = url.slice(MEDIA_URL_PREFIX.length);
  return isMediaKey(key) ? key : null;
}
