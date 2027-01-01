import { describe, expect, it } from 'vitest';
import {
  COVER_RULES,
  DISH_RULES,
  PhotoError,
  checkPhotoFile,
  checkPhotoSize,
  fitWithin,
} from './prepare-photo';

describe('fitWithin', () => {
  it('shrinks the longest side to the limit and keeps the shape', () => {
    expect(fitWithin(4000, 3000, 2400)).toEqual({ width: 2400, height: 1800 });
    expect(fitWithin(3000, 4000, 2400)).toEqual({ width: 1800, height: 2400 });
  });

  it('never enlarges a small photo', () => {
    expect(fitWithin(1200, 800, 2400)).toEqual({ width: 1200, height: 800 });
  });
});

describe('checkPhotoFile', () => {
  it('accepts JPG, PNG and WebP', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
      expect(() => checkPhotoFile({ type, size: 1000 })).not.toThrow();
    }
  });

  it('refuses other file types and huge files', () => {
    expect(() => checkPhotoFile({ type: 'image/gif', size: 1000 })).toThrow(PhotoError);
    expect(() => checkPhotoFile({ type: 'application/pdf', size: 1000 })).toThrow(PhotoError);
    expect(() => checkPhotoFile({ type: 'image/jpeg', size: 30 * 1024 * 1024 })).toThrow(
      /over 25 MB/,
    );
  });
});

describe('checkPhotoSize', () => {
  it('needs covers of at least 800×450 and dishes of at least 400×400', () => {
    expect(() => checkPhotoSize(800, 450, COVER_RULES)).not.toThrow();
    expect(() => checkPhotoSize(799, 600, COVER_RULES)).toThrow(/at least 800×450/);
    expect(() => checkPhotoSize(400, 400, DISH_RULES)).not.toThrow();
    expect(() => checkPhotoSize(600, 300, DISH_RULES)).toThrow(/This photo is 600×300/);
  });
});
