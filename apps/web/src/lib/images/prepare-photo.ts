/** Image types the server accepts for restaurant and dish photos. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Phone photos can be large; anything bigger than this is almost certainly not a photo. */
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

/** Longest side sent to the server. It resizes again, so this only keeps uploads quick. */
const MAX_UPLOAD_SIDE = 2400;

export interface PhotoRules {
  minWidth: number;
  minHeight: number;
}

export const COVER_RULES: PhotoRules = { minWidth: 800, minHeight: 450 };
export const DISH_RULES: PhotoRules = { minWidth: 400, minHeight: 400 };

/** A problem with the chosen file, worded for the person who picked it. */
export class PhotoError extends Error {}

/** Scales `width × height` down so the longest side is at most `max`, keeping the shape. */
export function fitWithin(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Checks a chosen file before any pixels are read. */
export function checkPhotoFile(file: Pick<File, 'type' | 'size'>): void {
  if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
    throw new PhotoError('Use a JPG, PNG or WebP photo.');
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new PhotoError('That file is over 25 MB. Pick a smaller photo.');
  }
}

/** Checks the photo is large enough to look sharp where it is shown. */
export function checkPhotoSize(width: number, height: number, rules: PhotoRules): void {
  if (width < rules.minWidth || height < rules.minHeight) {
    throw new PhotoError(
      `This photo is ${width}×${height}. Use one at least ${rules.minWidth}×${rules.minHeight} pixels.`,
    );
  }
}

/**
 * Gets a photo ready to upload: checks it, turns it the right way up and shrinks
 * very large phone photos in the browser so the upload is fast. The server still
 * checks and re-encodes every photo; this step is only for speed and clear errors.
 */
export async function preparePhoto(file: File, rules: PhotoRules): Promise<Blob> {
  checkPhotoFile(file);

  let bitmap: ImageBitmap;
  try {
    // "from-image" applies the camera's rotation, so portrait photos stay upright.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new PhotoError('This file could not be opened as a photo.');
  }

  try {
    checkPhotoSize(bitmap.width, bitmap.height, rules);
    const size = fitWithin(bitmap.width, bitmap.height, MAX_UPLOAD_SIDE);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9),
    );
    return blob ?? file;
  } finally {
    bitmap.close();
  }
}
