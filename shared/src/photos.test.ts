import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_THUMB_BYTES,
  photoFrameHead,
  photosOpen,
  readPhotoFrame,
  safeFileName,
  sniffPhotoType,
  sniffPreviewType,
} from './photos.ts';

const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from(
    parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );
const box = (size: number, brand: string, ...more: string[]) =>
  bytes([0, 0, 0, size], 'ftyp', brand, [0, 0, 0, 0], ...more);

describe('F8.5 photosOpen', () => {
  it('opens on the first day and in the archive, not before', () => {
    const dates = { startsOn: '2027-09-16', state: 'organisation' } as const;
    assert.equal(photosOpen(dates, '2027-09-15'), false);
    assert.equal(photosOpen(dates, '2027-09-16'), true);
    assert.equal(photosOpen({ startsOn: '2027-09-16', state: 'archive' }, '2027-03-01'), true);
    assert.equal(photosOpen({ startsOn: null, state: 'dates' }, '2027-09-16'), false);
  });
});

describe('F8.2 sniffPhotoType', () => {
  it('knows JPEG, PNG, WebP and HEIC by their first bytes', () => {
    assert.equal(sniffPhotoType(bytes([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
    assert.equal(sniffPhotoType(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
    assert.equal(sniffPhotoType(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ')), 'image/webp');
    assert.equal(sniffPhotoType(box(24, 'heic', 'mif1', 'heic')), 'image/heic');
    assert.equal(sniffPhotoType(box(24, 'mif1', 'mif1', 'heic')), 'image/heic');
  });
  it('rejects video, AVIF, PDF and nonsense', () => {
    assert.equal(sniffPhotoType(box(24, 'isom', 'iso2', 'mp41')), null);
    assert.equal(sniffPhotoType(box(24, 'avif', 'mif1', 'miaf')), null);
    assert.equal(sniffPhotoType(bytes('%PDF-1.4')), null);
    assert.equal(sniffPhotoType(bytes()), null);
  });
  it('lets a preview be WebP or JPEG only', () => {
    assert.equal(sniffPreviewType(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ')), 'image/webp');
    assert.equal(sniffPreviewType(bytes([0x89], 'PNG', [0x0d, 0x0a])), null);
  });
});

describe('photo frame', () => {
  const head = photoFrameHead(
    { width: 4, height: 3, name: 'IMG_1.heic' },
    bytes('aa'),
    bytes('bbb'),
  );
  const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
  it('carries details, both previews and the original unchanged', () => {
    const frame = readPhotoFrame(join(...head, bytes('original')))!;
    assert.deepEqual(frame.meta, { width: 4, height: 3, name: 'IMG_1.heic' });
    assert.equal(new TextDecoder().decode(frame.thumb), 'aa');
    assert.equal(new TextDecoder().decode(frame.preview), 'bbb');
    assert.equal(new TextDecoder().decode(frame.original), 'original');
  });
  it('refuses lengths that do not fit', () => {
    assert.equal(readPhotoFrame(join(...head).subarray(0, 12)), null);
    assert.equal(readPhotoFrame(bytes([0, 0, 0, 2], 'zz')), null);
    assert.equal(readPhotoFrame(bytes([0, 0, 0, 2], '{}', [0xff, 0xff, 0xff, 0xff])), null);
    assert.ok(MAX_THUMB_BYTES > 0);
  });
});

describe('safeFileName', () => {
  it('drops separators and quotes, falls back when nothing is left', () => {
    assert.equal(safeFileName('a"b/IMG 1.jpg', 'x'), 'abIMG 1.jpg');
    assert.equal(safeFileName('  ', 'foto'), 'foto');
    assert.equal(safeFileName('..', 'foto'), 'foto');
  });
});
