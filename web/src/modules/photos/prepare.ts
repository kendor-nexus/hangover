import { MAX_PHOTO_BYTES, PREVIEW_SIDE, sniffPhotoType, THUMB_SIDE } from '@hangover/shared';
import { canvasBlob, scaleImage } from '../../image.ts';
import { texts } from '../../i18n/index.tsx';
import { loadPart } from '../../sync/release.ts';

export type Prepared = {
  width: number;
  height: number;
  /** Small (480 px) and large (2048 px) preview, WebP or, where the browser cannot write it, JPEG. */
  thumb: Blob;
  preview: Blob;
};

/** Why a file cannot go up as a photo, or null (F8.2). */
export async function checkPhoto(file: File): Promise<string | null> {
  const t = texts().photos.refused;
  if (file.size === 0) return t.empty;
  if (file.size > MAX_PHOTO_BYTES) return t.tooBig;
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (!sniffPhotoType(head)) {
    return file.type.startsWith('video/') ? t.video : t.notPhoto;
  }
  return null;
}

async function toBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch (error) {
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (sniffPhotoType(head) !== 'image/heic') throw error;
  }
  // The browser cannot read HEIC: libheif does, and the original stays as it is.
  const { decodeHeic } = await loadPart(() => import('./heic.ts'));
  return createImageBitmap(await decodeHeic(file));
}

/** WebP, or JPEG where the browser answers a WebP request with another type (Safari). */
async function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  const webp = await canvasBlob(canvas, 'image/webp', 0.82);
  if (webp?.type === 'image/webp') return webp;
  const jpeg = await canvasBlob(canvas, 'image/jpeg', 0.85);
  if (!jpeg) throw new Error('Cannot write a preview');
  return jpeg;
}

/** Reads the size of a photo and draws its two previews on this device (docs/03-arch.md, API). */
export async function preparePhoto(file: File): Promise<Prepared> {
  const bitmap = await toBitmap(file);
  const { width, height } = bitmap;
  const large = scaleImage(bitmap, PREVIEW_SIDE, 'longest', 'high');
  // The small one comes from the large one: cheaper than reducing the full picture twice.
  const small = scaleImage(large, THUMB_SIDE, 'longest', 'high');
  return { width, height, preview: await encode(large), thumb: await encode(small) };
}
