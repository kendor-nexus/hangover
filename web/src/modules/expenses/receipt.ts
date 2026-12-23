import { canvasBlob, scaleImage } from '../../image.ts';

/** Longest side of a receipt on the way to the server (F10.2). */
const LONGEST = 1600;

export type NewReceipt = { id: string; type: 'image/jpeg'; data: string; url: string };

/**
 * Turns a photo into a JPEG of at most 1600 px for the queue (F7.18, F10.2); the device does the
 * work, the server keeps what it gets. Null if the browser cannot read or draw the picture.
 */
export async function receiptOf(file: File, id: string): Promise<NewReceipt | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  let canvas: HTMLCanvasElement;
  try {
    canvas = scaleImage(bitmap, LONGEST);
  } catch {
    return null;
  }
  const blob = await canvasBlob(canvas, 'image/jpeg', 0.8);
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const data = btoa(binary);
  return { id, type: 'image/jpeg', data, url: `data:image/jpeg;base64,${data}` };
}
