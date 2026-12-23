// Pictures by their first bytes, for every upload of the app: photos (F8.2) add HEIC, documents
// and receipts (F6.3, F7.18) PDF, pictures of destinations (F4.12) check them against their type.

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

/** Kind of a JPEG, PNG or WebP picture by its first bytes, null for anything else. */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (text(0, 6) === '\x89PNG\r\n') return 'image/png';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  return null;
}
