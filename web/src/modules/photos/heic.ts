import { loadPart } from '../../sync/release.ts';

/**
 * Decodes the first image of a HEIC file with libheif as WebAssembly, for browsers that cannot
 * read the iPhone format (F8.4). The 1.9 MB chunk loads only when such a file comes (docs/03-arch.md).
 */
export async function decodeHeic(file: Blob): Promise<ImageData> {
  // The large chunk can be gone after a release like the wrapper (N11).
  const { default: factory } = await loadPart(
    () => import('libheif-js/libheif-wasm/libheif-bundle.mjs'),
  );
  const libheif = await factory();
  const [image] = new libheif.HeifDecoder().decode(new Uint8Array(await file.arrayBuffer()));
  if (!image) throw new Error('No image in the HEIC file');
  const target = new ImageData(image.get_width(), image.get_height());
  return new Promise((resolve, reject) =>
    image.display(target, (shown) => (shown ? resolve(shown) : reject(new Error('HEIC failed')))),
  );
}
