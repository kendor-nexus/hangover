import { crc32, deflateSync } from 'node:zlib';
import type { ImageCandidate, ImageSource } from './index.ts';

/** Cities for which the fake finds no picture, to show a card without one (F4.13). */
const FAKE_WITHOUT_IMAGE = ['Skopje'];
/** File the fake does not know on Commons (F4.23). */
const FAKE_MISSING_FILE = 'Fehlt.jpg';
/** Suggestions per city. */
const FAKE_IMAGES_PER_CITY = 3;

const PALETTE = [
  [181, 71, 8],
  [20, 38, 79],
  [15, 59, 82],
  [42, 17, 72],
  [18, 64, 58],
  [184, 68, 46],
];

function hash(text: string): number {
  let h = 7;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 2_147_483_647;
  return h;
}

/** PNG in one colour, small and valid, so the browser shows it like a photo. */
export function solidPng(width: number, height: number, [r, g, b]: number[]): Uint8Array {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      raw[at] = r!;
      raw[at + 1] = g!;
      raw[at + 2] = b!;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Fake of Wikimedia without network (docs/04-impl.md, Fakes of external services). */
export function fakeImages(): ImageSource {
  return {
    async suggest(city, _country, limit) {
      if (FAKE_WITHOUT_IMAGE.includes(city)) return [];
      return Array.from({ length: Math.min(limit, FAKE_IMAGES_PER_CITY) }, (_, i) => ({
        url: `fake:${city}/${i + 1}`,
        title: `${city} ${i + 1}`,
        author: 'Fake-Fotograf',
        license: 'CC BY-SA 4.0',
        sourceUrl: null,
      }));
    },
    async file(name) {
      if (name === FAKE_MISSING_FILE) return null;
      return {
        url: `fake:file/${name}`,
        title: name.replace(/\.[a-z]+$/i, ''),
        author: 'Fake-Fotograf',
        license: 'CC BY 4.0',
        sourceUrl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name.replace(/ /g, '_'))}`,
      };
    },
    async fetch(candidate: ImageCandidate) {
      const colour = PALETTE[hash(candidate.url) % PALETTE.length]!;
      return { bytes: solidPng(64, 40, colour), type: 'image/png' };
    },
  };
}
