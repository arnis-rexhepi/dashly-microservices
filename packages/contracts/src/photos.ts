/**
 * Routes that take a raw photo as the request body, as the restaurant service
 * declares them. The gateway serves the same routes under `/api` and lets only
 * these through with a body bigger than its JSON limit.
 */
export const PHOTO_UPLOAD_ROUTES = [
  '/partner/restaurant/photo',
  '/partner/menu/items/:id/photo',
] as const;

/** Largest photo upload accepted, before any processing. */
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
