import { z } from 'zod';
import { sniffImageType } from './images.ts';
import type { WeekendState } from './weekend.ts';

/** Photos of a weekend (docs/02-spec.md, F8; docs/03-arch.md, API). */

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
const photoTypeSchema = z.enum(PHOTO_TYPES);
export type PhotoType = z.infer<typeof photoTypeSchema>;
/** Types of the two preview pictures; JPEG for browsers that cannot write WebP. */
export type PreviewType = 'image/webp' | 'image/jpeg';

export const MAX_PHOTO_BYTES = 30 * 1024 * 1024;
export const MAX_THUMB_BYTES = 512 * 1024;
const MAX_PREVIEW_BYTES = 3 * 1024 * 1024;
/** Longest side of the two preview pictures in pixels. */
export const THUMB_SIDE = 480;
export const PREVIEW_SIDE = 2048;
/** Content type of an upload that carries the original and both previews. */
export const PHOTO_FRAME_TYPE = 'application/x-hangover-photo';
/** Largest upload: the original, the previews and their lengths and details. */
export const MAX_PHOTO_FRAME_BYTES = MAX_PHOTO_BYTES + MAX_THUMB_BYTES + MAX_PREVIEW_BYTES + 4096;

const photoSchema = z.object({
  id: z.string(),
  personId: z.string(),
  /** Name of the file as the device gave it, shown and used when the original is saved. */
  name: z.string(),
  type: photoTypeSchema,
  size: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  /** Checksums of the original and the two previews, the keys of the files on the device. */
  sha256: z.string(),
  thumbSha256: z.string(),
  previewSha256: z.string(),
  createdAt: z.string(),
});
export type Photo = z.infer<typeof photoSchema>;

export const photoOverviewSchema = z.object({ photos: z.array(photoSchema) });
export type PhotoOverview = z.infer<typeof photoOverviewSchema>;

const PHOTO_VARIANTS = ['original', 'preview', 'thumb'] as const;
export const photoVariantSchema = z.enum(PHOTO_VARIANTS);
export type PhotoVariant = z.infer<typeof photoVariantSchema>;

/** Details the device sends with a photo. */
export const photoMetaSchema = z.object({
  width: z.number().int().min(1).max(100_000),
  height: z.number().int().min(1).max(100_000),
  name: z.string().trim().max(200).default(''),
});
export type PhotoMeta = z.input<typeof photoMetaSchema>;

/** Photos are taken from the first day of the weekend on, and in the archive (F8.5). */
export function photosOpen(
  weekend: { startsOn: string | null; state: WeekendState },
  today: string,
): boolean {
  return weekend.state === 'archive' || (weekend.startsOn !== null && today >= weekend.startsOn);
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx']);

/** Kind of a photo by its first bytes, null if it is none of the allowed ones (F8.2). */
export function sniffPhotoType(bytes: Uint8Array): PhotoType | null {
  const text = (from: number, to: number) =>
    String.fromCharCode(...bytes.subarray(from, Math.max(from, Math.min(to, bytes.length))));
  const image = sniffImageType(bytes);
  if (image) return image;
  if (text(4, 8) === 'ftyp') {
    // The major brand and the compatible ones follow the box header; AVIF and video do not match.
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    const end = Math.min(size, bytes.length, 256);
    const brands = [text(8, 12)];
    for (let at = 16; at + 4 <= end; at += 4) brands.push(text(at, at + 4));
    if (brands.some((brand) => HEIC_BRANDS.has(brand))) return 'image/heic';
  }
  return null;
}

/** Type of a preview picture, null if it is no WebP or JPEG. */
export function sniffPreviewType(bytes: Uint8Array): PreviewType | null {
  const type = sniffPhotoType(bytes);
  return type === 'image/webp' || type === 'image/jpeg' ? type : null;
}

const lengthOf = (n: number) =>
  new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

/**
 * The parts of an upload in front of the original: details, small and large preview, each with its
 * length. The device appends the original, so the file never needs to be copied.
 */
export function photoFrameHead(
  meta: PhotoMeta,
  thumb: Uint8Array,
  preview: Uint8Array,
): Uint8Array[] {
  const details = new TextEncoder().encode(JSON.stringify(meta));
  return [
    lengthOf(details.length),
    details,
    lengthOf(thumb.length),
    thumb,
    lengthOf(preview.length),
    preview,
  ];
}

export type PhotoFrame = {
  meta: unknown;
  thumb: Uint8Array;
  preview: Uint8Array;
  original: Uint8Array;
};

/** Takes an upload apart; null if its lengths do not fit the bytes. */
export function readPhotoFrame(bytes: Uint8Array): PhotoFrame | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const part = (limit: number): Uint8Array | null => {
    if (at + 4 > bytes.length) return null;
    const length = view.getUint32(at);
    if (length > limit || at + 4 + length > bytes.length) return null;
    const out = bytes.subarray(at + 4, at + 4 + length);
    at += 4 + length;
    return out;
  };
  const details = part(4096);
  const thumb = part(MAX_THUMB_BYTES);
  const preview = part(MAX_PREVIEW_BYTES);
  if (!details || !thumb || !preview) return null;
  let meta: unknown;
  try {
    meta = JSON.parse(new TextDecoder().decode(details));
  } catch {
    return null;
  }
  return { meta, thumb, preview, original: bytes.subarray(at) };
}

/** Name of a photo for saving, without characters a file system or header would not take. */
export function safeFileName(name: string, fallback: string): string {
  const cleaned = [...name]
    .filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127 && !'"\\/:*?<>|'.includes(c))
    .join('')
    .trim()
    .slice(0, 120);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback;
}
