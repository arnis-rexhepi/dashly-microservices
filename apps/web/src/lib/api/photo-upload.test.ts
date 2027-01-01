import { describe, expect, it } from 'vitest';
import { isPhotoUpload } from './photo-upload';

describe('isPhotoUpload', () => {
  it('matches the cover and dish photo uploads', () => {
    expect(isPhotoUpload('POST', ['partner', 'restaurant', 'photo'])).toBe(true);
    expect(isPhotoUpload('POST', ['partner', 'menu', 'items', 'abc-123', 'photo'])).toBe(true);
  });

  it('ignores other methods and paths, so they keep the 1 MiB limit', () => {
    expect(isPhotoUpload('DELETE', ['partner', 'restaurant', 'photo'])).toBe(false);
    expect(isPhotoUpload('POST', ['partner', 'restaurant'])).toBe(false);
    expect(isPhotoUpload('POST', ['orders', 'photo'])).toBe(false);
    expect(isPhotoUpload('POST', ['partner', 'menu', 'items', 'a', 'b', 'photo'])).toBe(false);
  });
});
