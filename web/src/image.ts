/** Pictures made smaller on the device; the server computes no pictures (docs/03-arch.md). */

/**
 * Draws a picture on a canvas whose longest side, or only its width, is at most `limit` px; a
 * smaller picture keeps its size. A bitmap is closed afterwards, it is of no further use.
 */
export function scaleImage(
  source: ImageBitmap | HTMLCanvasElement,
  limit: number,
  by: 'longest' | 'width' = 'longest',
  quality?: ImageSmoothingQuality,
): HTMLCanvasElement {
  try {
    const { width, height } = source;
    const ratio = Math.min(1, limit / (by === 'width' ? width : Math.max(width, height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas');
    if (quality) context.imageSmoothingQuality = quality;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    if (source instanceof ImageBitmap) source.close();
  }
}

/** The canvas as a file of the type, or null where the browser cannot write it. */
export const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
