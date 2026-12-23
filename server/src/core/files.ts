import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { sniffImageType } from '@hangover/shared';
import { getRow, run, type Database } from '../db/database.ts';
import { notFound } from './errors.ts';

/** Pictures the API takes and serves (F4.12); other kinds come with their modules. */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** The first bytes match the stated type, so no other content passes as a picture. */
export function isImageOf(bytes: Uint8Array, type: string): boolean {
  if (sniffImageType(bytes) !== type) return false;
  // A PNG needs its whole signature here, with the two bytes after the line break.
  return type !== 'image/png' || (bytes[6] === 0x1a && bytes[7] === 0x0a);
}

/** Files under their SHA-256 in the data folder, recorded in the table `file` (docs/03-arch.md). */
export type FileStore = {
  /** Stores the bytes once and returns their checksum. */
  put(db: Database, bytes: Uint8Array, type: string, now: Date): string;
  read(db: Database, sha256: string): { bytes: Buffer; type: string };
  /** Path, type and size of a recorded file, to stream it instead of reading it whole. */
  locate(db: Database, sha256: string): { file: string; type: string; size: number };
  /** Everything in the folder with its last change, also halves of uploads (N9). */
  list(): { name: string; modifiedMs: number }[];
  /** Deletes a file of the folder by its name; a missing one is no error. */
  remove(name: string): void;
};

/** Checksums of the files a module still needs, read from its tables (N9). */
export type FileReferences = (db: Database) => Iterable<string>;

export const SHA256 = /^[0-9a-f]{64}$/;

/** Store in `dir`; without a folder it keeps nothing and finds nothing. */
export function fileStore(dir: string | null): FileStore {
  return {
    put(db, bytes, type, now) {
      if (!dir) throw new Error('This server has no folder for files');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const target = path.join(dir, sha256);
      if (!existsSync(target)) {
        mkdirSync(dir, { recursive: true });
        const partial = `${target}.${process.pid}.part`;
        writeFileSync(partial, bytes);
        renameSync(partial, target);
      }
      // Storing a known file again starts its grace period anew, so the clean-up cannot take it
      // while the caller has not yet written its reference, as in the picture search (N9).
      run(
        db,
        `INSERT INTO file (sha256, type, size, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (sha256) DO UPDATE SET created_at = excluded.created_at`,
        sha256,
        type,
        bytes.length,
        now.toISOString(),
      );
      return sha256;
    },
    read(db, sha256) {
      const row = getRow<{ type: string }>(db, 'SELECT type FROM file WHERE sha256 = ?', sha256);
      const file = dir && SHA256.test(sha256) ? path.join(dir, sha256) : null;
      if (!row || !file || !existsSync(file)) throw notFound('File');
      return { bytes: readFileSync(file), type: row.type };
    },
    locate(db, sha256) {
      const row = getRow<{ type: string }>(db, 'SELECT type FROM file WHERE sha256 = ?', sha256);
      const file = dir && SHA256.test(sha256) ? path.join(dir, sha256) : null;
      if (!row || !file || !existsSync(file)) throw notFound('File');
      return { file, type: row.type, size: statSync(file).size };
    },
    list() {
      if (!dir || !existsSync(dir)) return [];
      return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => ({
          name: entry.name,
          modifiedMs: statSync(path.join(dir, entry.name)).mtimeMs,
        }));
    },
    remove(name) {
      // Only plain names of the folder: nothing can reach outside it.
      if (dir && name === path.basename(name)) rmSync(path.join(dir, name), { force: true });
    },
  };
}
