import { MAX_PHOTO_BYTES } from '@dashly/contracts';
import { AppError } from '@dashly/node-kit';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  isPhotoContentType,
  outputSize,
  PHOTO_SPECS,
  preparePhoto,
  sniffFormat,
} from '../src/media/photo-rules.js';

/** A plain red test image in memory. */
function image(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: '#e8412c' } });
}

/** The error code a rejected photo gets, or undefined when it was accepted. */
async function rejection(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    throw err;
  }
}

describe('preparePhoto', () => {
  it.each([
    ['image/jpeg', () => image(1000, 1000).jpeg().toBuffer()],
    ['image/png', () => image(1000, 1000).png().toBuffer()],
    ['image/webp', () => image(1000, 1000).webp().toBuffer()],
  ])('accepts %s and stores it as WebP', async (type, make) => {
    const output = await preparePhoto('dish', await make(), type);
    const metadata = await sharp(output).metadata();
    expect(metadata).toMatchObject({ format: 'webp', width: 800, height: 800 });
  });

  it('crops a cover photo to 1600×1000', async () => {
    const output = await preparePhoto(
      'cover',
      await image(3000, 2000).jpeg().toBuffer(),
      'image/jpeg',
    );
    expect(await sharp(output).metadata()).toMatchObject({ width: 1600, height: 1000 });
  });

  it('crops a small photo instead of enlarging it', async () => {
    const output = await preparePhoto('cover', await image(800, 450).png().toBuffer(), 'image/png');
    expect(await sharp(output).metadata()).toMatchObject({ width: 720, height: 450 });
  });

  it('removes EXIF data such as the copyright or GPS position', async () => {
    const input = await image(1000, 1000)
      .jpeg()
      .withExif({ IFD0: { Copyright: 'x', Artist: 'Someone' } })
      .toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();

    const output = await preparePhoto('dish', input, 'image/jpeg');
    const metadata = await sharp(output).metadata();
    expect(metadata.exif).toBeUndefined();
    expect(metadata.xmp).toBeUndefined();
    expect(output.includes('Someone')).toBe(false);
  });

  it('turns a photo upright from its EXIF orientation and drops the tag', async () => {
    // Stored 1200 wide and 900 high, but tagged "rotate 90°": shown 900 wide and 1200 high.
    const input = await image(1200, 900).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const output = await preparePhoto('cover', input, 'image/jpeg');
    const metadata = await sharp(output).metadata();
    // The upright photo is 900×1200, so the widest 16:10 crop is 900×563.
    expect(metadata).toMatchObject({ width: 900, height: 563 });
    expect(metadata.orientation).toBeUndefined();
  });

  it('drops bytes hidden after the image data', async () => {
    const hidden = Buffer.from('<?php system($_GET["c"]); ?>');
    const input = Buffer.concat([await image(500, 500).jpeg().toBuffer(), hidden]);
    const output = await preparePhoto('dish', input, 'image/jpeg');
    expect(output.includes(hidden)).toBe(false);
  });

  it('refuses content types other than JPEG, PNG and WebP', async () => {
    const jpeg = await image(500, 500).jpeg().toBuffer();
    expect(await rejection(preparePhoto('dish', jpeg, 'image/gif'))).toBe('unsupported_image_type');
    expect(await rejection(preparePhoto('dish', jpeg, 'text/plain'))).toBe(
      'unsupported_image_type',
    );
    expect(await rejection(preparePhoto('dish', jpeg, undefined))).toBe('unsupported_image_type');
  });

  it('checks the real format, not the content type the client sent', async () => {
    const gif = await image(500, 500).gif().toBuffer();
    expect(await rejection(preparePhoto('dish', gif, 'image/jpeg'))).toBe('unsupported_image_type');

    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><script>alert(1)</script></svg>',
    );
    expect(await rejection(preparePhoto('dish', svg, 'image/png'))).toBe('unsupported_image_type');
    expect(await rejection(preparePhoto('dish', Buffer.from('hello'), 'image/webp'))).toBe(
      'unsupported_image_type',
    );
  });

  it('refuses a body that is not raw bytes, for example parsed JSON', async () => {
    expect(await rejection(preparePhoto('dish', { url: 'x' }, 'image/jpeg'))).toBe(
      'unsupported_image_type',
    );
  });

  it('refuses photos below the minimum size of their kind', async () => {
    const small = await image(799, 450).jpeg().toBuffer();
    expect(await rejection(preparePhoto('cover', small, 'image/jpeg'))).toBe('image_too_small');
    expect(await rejection(preparePhoto('dish', small, 'image/jpeg'))).toBeUndefined();
    const tiny = await image(400, 399).jpeg().toBuffer();
    expect(await rejection(preparePhoto('dish', tiny, 'image/jpeg'))).toBe('image_too_small');
  });

  it('refuses damaged files', async () => {
    const jpeg = await image(1000, 1000).jpeg().toBuffer();
    const truncated = jpeg.subarray(0, Math.floor(jpeg.length / 2));
    expect(await rejection(preparePhoto('dish', truncated, 'image/jpeg'))).toBe('image_unreadable');
    const garbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2000, 7)]);
    expect(await rejection(preparePhoto('dish', garbage, 'image/jpeg'))).toBe('image_unreadable');
  });

  it('refuses images with too many pixels, whatever their file size', async () => {
    const huge = await image(8000, 6000).png({ compressionLevel: 9 }).toBuffer();
    expect(huge.length).toBeLessThan(MAX_PHOTO_BYTES);
    expect(await rejection(preparePhoto('cover', huge, 'image/png'))).toBe('image_unreadable');
  });

  it('refuses uploads over 8 MB', async () => {
    const big = Buffer.alloc(MAX_PHOTO_BYTES + 1);
    big.set([0xff, 0xd8, 0xff]);
    const error = await preparePhoto('dish', big, 'image/jpeg').catch((err: unknown) => err);
    expect(error).toMatchObject({ statusCode: 413, code: 'payload_too_large' });
  });
});

describe('outputSize', () => {
  it('uses the full output size when the photo is big enough', () => {
    expect(outputSize({ width: 4000, height: 3000 }, PHOTO_SPECS.cover)).toEqual({
      width: 1600,
      height: 1000,
    });
    expect(outputSize({ width: 900, height: 2000 }, PHOTO_SPECS.dish)).toEqual({
      width: 800,
      height: 800,
    });
  });

  it('keeps the aspect ratio and never enlarges', () => {
    expect(outputSize({ width: 1000, height: 500 }, PHOTO_SPECS.cover)).toEqual({
      width: 800,
      height: 500,
    });
    expect(outputSize({ width: 450, height: 600 }, PHOTO_SPECS.dish)).toEqual({
      width: 450,
      height: 450,
    });
  });
});

describe('format helpers', () => {
  it('recognises JPEG, PNG and WebP by their first bytes only', async () => {
    expect(sniffFormat(await image(10, 10).jpeg().toBuffer())).toBe('jpeg');
    expect(sniffFormat(await image(10, 10).png().toBuffer())).toBe('png');
    expect(sniffFormat(await image(10, 10).webp().toBuffer())).toBe('webp');
    expect(sniffFormat(await image(10, 10).gif().toBuffer())).toBeNull();
    expect(sniffFormat(Buffer.from('<svg/>'))).toBeNull();
    expect(sniffFormat(Buffer.alloc(0))).toBeNull();
  });

  it('reads content types without case or parameters', () => {
    expect(isPhotoContentType('IMAGE/JPEG')).toBe(true);
    expect(isPhotoContentType('image/png; charset=binary')).toBe(true);
    expect(isPhotoContentType('image/svg+xml')).toBe(false);
    expect(isPhotoContentType(undefined)).toBe(false);
  });
});
