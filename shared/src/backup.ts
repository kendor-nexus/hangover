import { z } from 'zod';

/** Response of `GET /api/backup`: the last backup of the server (N2). */
export const backupInfoSchema = z.object({
  name: z.string(),
  /** Calendar day of the backup in the time zone TZ, YYYY-MM-DD. */
  day: z.string(),
  size: z.number().int(),
  createdAt: z.string(),
  /** Older than two days: the administrator is warned in the Manage view (N2b). */
  stale: z.boolean(),
});
export type BackupInfo = z.infer<typeof backupInfoSchema>;

/** One entry of the directory of files: the file lies under `files/<sha256>`. */
const fileEntrySchema = z.object({
  sha256: z.string(),
  type: z.string(),
  size: z.number().int(),
});

/** Response of `GET /api/files`, sent as a stream. */
export const fileListSchema = z.object({ files: z.array(fileEntrySchema) });
