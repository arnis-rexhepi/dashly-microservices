import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { isMediaKey } from './media-key.js';

/**
 * Where uploaded photos live. The app only talks to this interface, so the local
 * disk can be swapped for cloud object storage (S3 and the like) later.
 */
export interface MediaStorage {
  /** Stores a file under `key`, replacing any file already there. */
  save(key: string, bytes: Buffer): Promise<void>;
  /** The file's bytes, or null when there is no such file. */
  read(key: string): Promise<Buffer | null>;
  /** Removes the file; a file that is already gone is not an error. */
  delete(key: string): Promise<void>;
}

/** Keeps photos in a folder on the local disk (a Docker volume in development). */
export class LocalMediaStorage implements MediaStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async save(key: string, bytes: Buffer): Promise<void> {
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    // Write to a temporary name first and rename it into place: a rename is
    // atomic, so nobody can ever read a half-written photo.
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, bytes, { flag: 'wx' });
      await rename(temporary, path);
    } catch (err) {
      await rm(temporary, { force: true });
      throw err;
    }
  }

  async read(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathOf(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  /** The file's path; refuses any key that is not a generated photo name. */
  private pathOf(key: string): string {
    if (!isMediaKey(key)) throw new Error(`invalid media key: ${key}`);
    const path = join(this.root, key);
    // The key check already rules this out; this second check keeps the folder
    // safe even if the key format is ever loosened.
    if (!path.startsWith(this.root + sep)) throw new Error(`invalid media key: ${key}`);
    return path;
  }
}
