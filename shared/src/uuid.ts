/**
 * UUID version 7: 48 bits of Unix time in milliseconds, then random bits (RFC 9562).
 * Keys sort by creation time; devices create them offline too (docs/03-arch.md, Data model).
 */
let lastTime = -1;
let counter = 0;

export function uuidv7(now: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  // Within one millisecond the 12 bits after the version count up from a random start, so keys
  // made one after another sort in that order (RFC 9562, method 1).
  if (now === lastTime && counter < 0xfff) {
    counter++;
  } else {
    lastTime = now;
    counter = ((bytes[6]! & 0x07) << 8) | bytes[7]!;
  }
  bytes[6] = counter >> 8;
  bytes[7] = counter & 0xff;
  let time = BigInt(now);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(time & 0xffn);
    time >>= 8n;
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
