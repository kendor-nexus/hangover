import {
  MAX_PHOTO_BYTES,
  photoMetaSchema,
  photosOpen,
  readPhotoFrame,
  sniffPhotoType,
  sniffPreviewType,
  uuidv7,
  type Photo,
  type PhotoOverview,
  type PhotoVariant,
} from '@hangover/shared';
import type { Context } from '../../core/context.ts';
import { AppError, notFound, validation } from '../../core/errors.ts';
import { authorize, bumpVersion, getWeekend } from '../../core/weekends.ts';
import { allRows, getRow, run, transaction } from '../../db/database.ts';

type PhotoRow = {
  id: string;
  weekend_id: string;
  created_by: string;
  name: string;
  width: number;
  height: number;
  original_sha256: string;
  thumb_sha256: string;
  preview_sha256: string;
  created_at: string;
  type: Photo['type'];
  size: number;
};

const SELECT = `SELECT p.*, f.type, f.size FROM photo p JOIN file f ON f.sha256 = p.original_sha256`;

const toPhoto = (row: PhotoRow): Photo => ({
  id: row.id,
  personId: row.created_by,
  name: row.name,
  type: row.type,
  size: row.size,
  width: row.width,
  height: row.height,
  sha256: row.original_sha256,
  thumbSha256: row.thumb_sha256,
  previewSha256: row.preview_sha256,
  createdAt: row.created_at,
});

/** Photos of a weekend, the newest first; every participant sees them all (F8.1). */
export function getPhotos(ctx: Context, weekendId: string): PhotoOverview {
  authorize(ctx, weekendId, 'weekend.read');
  return {
    photos: allRows<PhotoRow>(
      ctx.db,
      `${SELECT} WHERE p.weekend_id = ? ORDER BY p.created_at DESC, p.id DESC`,
      weekendId,
    ).map(toPhoto),
  };
}

const invalid = (reason: string, message: string, field?: string) =>
  validation(reason, message, field);

/**
 * Takes a photo with its two previews, which the device made (F8.1): the original is kept as it
 * came. Only from the first day on, in the archive too (F8.5); other files with a reason (F8.2).
 */
export function putPhoto(ctx: Context, weekendId: string, body: Uint8Array): PhotoOverview {
  authorize(ctx, weekendId, 'photo.add');
  const weekend = getWeekend(ctx, weekendId);
  if (!photosOpen(weekend, ctx.today)) {
    throw new AppError(409, 'conflict', 'Photos can be added from the first day of the weekend on');
  }
  const frame = readPhotoFrame(body);
  if (!frame) throw invalid('incomplete', 'The upload is incomplete', 'body');
  const meta = photoMetaSchema.safeParse(frame.meta);
  if (!meta.success)
    throw invalid('missing_size', 'Width and height of the photo are missing', 'meta');
  if (frame.original.length === 0) throw invalid('empty', 'The file is empty', 'original');
  if (frame.original.length > MAX_PHOTO_BYTES)
    throw invalid('too_large', 'The photo is larger than 30 MB', 'original');
  const type = sniffPhotoType(frame.original);
  if (!type)
    throw invalid(
      'not_a_photo',
      'Only photos as JPEG, PNG, WebP or HEIC are accepted, no videos',
      'original',
    );
  const thumbType = sniffPreviewType(frame.thumb);
  const previewType = sniffPreviewType(frame.preview);
  if (!thumbType || !previewType)
    throw invalid('wrong_preview', 'The previews must be WebP or JPEG', 'preview');
  const original = ctx.files.put(ctx.db, frame.original, type, ctx.now);
  const thumb = ctx.files.put(ctx.db, frame.thumb, thumbType, ctx.now);
  const preview = ctx.files.put(ctx.db, frame.preview, previewType, ctx.now);
  transaction(ctx.db, () => {
    run(
      ctx.db,
      `INSERT INTO photo (id, weekend_id, created_by, name, width, height, original_sha256,
         thumb_sha256, preview_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      uuidv7(ctx.now.getTime()),
      weekendId,
      ctx.actor.personId,
      meta.data.name,
      meta.data.width,
      meta.data.height,
      original,
      thumb,
      preview,
      ctx.now.toISOString(),
    );
    bumpVersion(ctx.db, weekendId);
  });
  return getPhotos(ctx, weekendId);
}

function photoRow(ctx: Context, weekendId: string, photoId: string): PhotoRow {
  const row = getRow<PhotoRow>(
    ctx.db,
    `${SELECT} WHERE p.id = ? AND p.weekend_id = ?`,
    photoId,
    weekendId,
  );
  if (!row) throw notFound('Photo');
  return row;
}

/** Deletes a photo: the person who uploaded it and the organizers (F8.6). */
export function deletePhoto(ctx: Context, weekendId: string, photoId: string): PhotoOverview {
  authorize(ctx, weekendId, 'weekend.read');
  const row = photoRow(ctx, weekendId, photoId);
  authorize(ctx, weekendId, row.created_by === ctx.actor.personId ? 'photo.own' : 'photo.others');
  transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM photo WHERE id = ?', photoId);
    bumpVersion(ctx.db, weekendId);
  });
  return getPhotos(ctx, weekendId);
}

/**
 * The original as it came (F8.3) or one of the previews; no public address (F6.7). Located, not
 * read: the route streams it, so an original of 30 MB never sits in memory (N10).
 */
export function readPhoto(
  ctx: Context,
  weekendId: string,
  photoId: string,
  variant: PhotoVariant,
): { file: string; type: string; size: number; name: string } {
  authorize(ctx, weekendId, 'weekend.read');
  const row = photoRow(ctx, weekendId, photoId);
  const sha256 =
    variant === 'original'
      ? row.original_sha256
      : variant === 'preview'
        ? row.preview_sha256
        : row.thumb_sha256;
  return { ...ctx.files.locate(ctx.db, sha256), name: row.name };
}
