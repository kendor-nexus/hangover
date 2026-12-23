import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// The worker is a file of the build from the same origin, so the Content-Security-Policy needs no
// exception and the service worker holds it for use without connection (docs/03-arch.md, API).
GlobalWorkerOptions.workerSrc = workerUrl;

/** Longest side of a canvas in pixels; larger pages are scaled down by the browser. */
const MAX_PIXELS = 2400;

/**
 * Draws the pages of a PDF one below the other into `host`, as wide as `host`. Each page reserves
 * its place before it is drawn, so nothing moves while the pages appear. Returns what stops it.
 */
export async function showPdf(host: HTMLElement, bytes: ArrayBuffer): Promise<() => void> {
  let stopped = false;
  const task = getDocument({
    data: new Uint8Array(bytes.slice(0)),
    // No fonts from data addresses: they are against the policy.
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
  });
  const pdf = await task.promise;
  const stop = () => {
    stopped = true;
    void task.destroy();
  };
  const pages = await Promise.all(
    Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)),
  );
  if (stopped) return stop;
  const width = host.clientWidth || 360;
  const targets = pages.map((page) => {
    const base = page.getViewport({ scale: 1 });
    const wrapper = document.createElement('div');
    wrapper.className = 'pdf-page';
    wrapper.style.aspectRatio = `${base.width} / ${base.height}`;
    const canvas = document.createElement('canvas');
    wrapper.append(canvas);
    host.append(wrapper);
    const pixels = Math.min(MAX_PIXELS, Math.max(width * Math.min(devicePixelRatio, 2), 1000));
    return { page, canvas, scale: pixels / base.width };
  });
  void (async () => {
    for (const { page, canvas, scale } of targets) {
      if (stopped) return;
      try {
        // The caller sizes the canvas; the reader draws into what it finds.
        const viewport = page.getViewport({ scale });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, viewport }).promise;
      } catch {
        return;
      }
    }
  })();
  return stop;
}
