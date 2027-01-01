import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from '@dashly/node-kit';
import { LOGGER, MEDIA_STORAGE } from '../common/tokens.js';
import { mediaKeyOf, mediaUrl, newPhotoKey } from './media-key.js';
import type { MediaStorage } from './media-storage.js';
import type { PhotoUpload } from './photo-upload.js';
import { preparePhoto, type PhotoKind } from './photo-rules.js';

/** Turns uploads into stored photos, and removes photos that are no longer used. */
@Injectable()
export class Photos {
  constructor(
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Checks and re-encodes an upload, stores it under a new name and returns its public URL. */
  async store(restaurantId: string, kind: PhotoKind, upload: PhotoUpload): Promise<string> {
    const photo = await preparePhoto(kind, upload.bytes, upload.contentType);
    const key = newPhotoKey(restaurantId);
    await this.storage.save(key, photo);
    return mediaUrl(key);
  }

  /**
   * Points a record at a new photo (or none) and tidies up the files: `save` makes
   * the change and returns the record with the photo URL it replaced. Once saved,
   * the replaced file is deleted; if saving fails, the new file is deleted instead,
   * because nothing points at it.
   */
  async replace<T>(
    imageUrl: string | null,
    save: () => Promise<{ record: T; previous: string | null }>,
  ): Promise<T> {
    let saved: { record: T; previous: string | null };
    try {
      saved = await save();
    } catch (err) {
      await this.discard(imageUrl);
      throw err;
    }
    if (saved.previous !== imageUrl) await this.discard(saved.previous);
    return saved.record;
  }

  /**
   * Deletes a stored photo by its URL. URLs that are not ours (seed images under
   * `/images/`) are left alone. Never throws: a leftover file only costs disk
   * space, so it must not fail the change that replaced it.
   */
  async discard(url: string | null): Promise<void> {
    const key = mediaKeyOf(url);
    if (!key) return;
    try {
      await this.storage.delete(key);
    } catch (err) {
      this.logger.warn({ err, key }, 'could not delete a stored photo');
    }
  }
}
