import { MAX_PHOTO_BYTES } from '@dashly/contracts';
import { AppError } from '@dashly/node-kit';
import sharp, { type SharpOptions } from 'sharp';

/** The two kinds of photo a partner can upload. */
export type PhotoKind = 'cover' | 'dish';

/** Content types a photo may be sent as. */
export const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Sizes of each kind: uploads smaller than the minimum are refused, bigger ones are cut down to the output size. */
export const PHOTO_SPECS: Record<PhotoKind, PhotoSpec> = {
  cover: { minWidth: 800, minHeight: 450, width: 1600, height: 1000 },
  dish: { minWidth: 400, minHeight: 400, width: 800, height: 800 },
};

export interface PhotoSpec {
  minWidth: number;
  minHeight: number;
  /** Output size; the output always has this aspect ratio. */
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

type DecodedFormat = 'jpeg' | 'png' | 'webp';
const DECODED_FORMATS: readonly string[] = ['jpeg', 'png', 'webp'] satisfies DecodedFormat[];

const READ_OPTIONS: SharpOptions = {
  // Refuses "decompression bombs": a tiny file that claims to be a huge image.
  // 40 megapixels still fits photos from most phone cameras.
  limitInputPixels: 40_000_000,
  // Stop on broken pixel data, but accept the harmless warnings many phone photos carry.
  failOn: 'error',
};

/**
 * Checks an uploaded photo and turns it into the stored WebP file: upright,
 * cropped to the kind's aspect ratio, at most the kind's output size.
 *
 * The image is always re-encoded, never stored as sent. Sharp drops all metadata
 * by default (EXIF with GPS location, camera details, comments), and
 * re-encoding also drops anything hidden after the image data. Do not add
 * `withMetadata()` or `keepExif()` here.
 */
export async function preparePhoto(
  kind: PhotoKind,
  bytes: unknown,
  contentType: string | undefined,
): Promise<Buffer> {
  if (!Buffer.isBuffer(bytes) || !isPhotoContentType(contentType)) throw unsupportedType();
  if (bytes.length > MAX_PHOTO_BYTES) throw photoTooLarge();
  // Look at the first bytes before handing the file to an image decoder, so the
  // decoders for other formats (SVG, TIFF, PDF...) never see uploaded data.
  if (sniffFormat(bytes) === null) throw unsupportedType();

  let source: Size;
  try {
    const metadata = await sharp(bytes, READ_OPTIONS).metadata();
    // The header is trusted only after the decoder agrees on the format.
    if (!DECODED_FORMATS.includes(metadata.format)) throw unsupportedType();
    // Width and height as the photo will be shown, after EXIF rotation.
    source = metadata.autoOrient;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw unreadable();
  }

  const spec = PHOTO_SPECS[kind];
  if (source.width < spec.minWidth || source.height < spec.minHeight) {
    throw AppError.unprocessable(
      'image_too_small',
      `This photo is ${source.width}×${source.height} pixels. Use one of at least ${spec.minWidth}×${spec.minHeight}.`,
    );
  }

  const output = outputSize(source, spec);
  try {
    return await sharp(bytes, READ_OPTIONS)
      // Without an angle, rotate() turns the photo upright using its EXIF orientation.
      .rotate()
      .resize(output.width, output.height, { fit: 'cover' })
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    throw unreadable();
  }
}

/**
 * The size of the stored photo: the spec's aspect ratio, as big as the spec
 * allows but never bigger than the largest crop of the source, so small uploads
 * are cropped instead of blown up.
 */
export function outputSize(source: Size, spec: Pick<PhotoSpec, 'width' | 'height'>): Size {
  const aspect = spec.width / spec.height;
  const cropWidth = Math.min(source.width, source.height * aspect);
  const width = Math.min(spec.width, Math.floor(cropWidth));
  return { width, height: Math.round(width / aspect) };
}

/** The format a file starts like, judged only by its signature bytes. */
export function sniffFormat(bytes: Buffer): DecodedFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** True for `image/jpeg`, `image/png` and `image/webp`, ignoring case and parameters. */
export function isPhotoContentType(contentType: string | undefined): boolean {
  const essence = contentType?.split(';')[0]?.trim().toLowerCase();
  return (PHOTO_CONTENT_TYPES as readonly string[]).includes(essence ?? '');
}

/** The error for an upload over the size limit. */
export function photoTooLarge(): AppError {
  return new AppError(
    413,
    'payload_too_large',
    `Photos can be at most ${MAX_PHOTO_BYTES / (1024 * 1024)} MB.`,
  );
}

function unsupportedType(): AppError {
  return AppError.unprocessable('unsupported_image_type', 'Upload a JPEG, PNG or WebP photo.');
}

function unreadable(): AppError {
  return AppError.unprocessable(
    'image_unreadable',
    'This photo could not be read. It may be damaged; try another one.',
  );
}
