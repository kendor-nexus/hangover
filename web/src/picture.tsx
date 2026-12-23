import { useId } from 'react';

/**
 * Drawn city as in the UI draft, the picture of a weekend until the destination module brings the
 * picture of its destination. Derived from the id, so a weekend keeps its picture.
 */
const COLOURS = [
  ['#3b1d5a', '#f08a4b', '#7a3558', '#2b1433', '#ffd58a'],
  ['#14264f', '#c96a8f', '#3b3f7a', '#141a3a', '#ffe3c0'],
  ['#0f3b52', '#8fd0c8', '#2c6473', '#0b2a38', '#fff3cf'],
  ['#b8442e', '#ffc765', '#93402f', '#4c1c20', '#fff0b8'],
  ['#1d3557', '#9cc5dd', '#3f6184', '#14233c', '#ffffff'],
  ['#2a1148', '#e0557a', '#5a2470', '#1c0a30', '#ffc9a8'],
  ['#12403a', '#b9cf7a', '#2d6a58', '#0c2b28', '#f7f3c0'],
  ['#14405f', '#ffb27a', '#3d5f7d', '#152a40', '#ffe9a8'],
] as const;
const LANDMARKS = ['bruecke', 'kuppel', 'turm', 'vulkan'] as const;

function hash(text: string): number {
  let h = 7;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 2147483647;
  return h;
}

function draw(key: string, gradient: string): string {
  const h = hash(key);
  const p = h % 8;
  const art = LANDMARKS[h % 4]!;
  const seed = (h % 97) + 1;
  const [o, u, hi, v, s] = COLOURS[p]!;
  let r = seed * 7919 + p * 104729 + 13;
  const z = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
  const row = (colour: string, base: number, min: number, max: number, b: number) => {
    let x = -10;
    let d = '';
    while (x < 410) {
      const w = b * (0.6 + z());
      const height = min + z() * (max - min);
      d += `M${x.toFixed(0)} ${base}v-${height.toFixed(0)}h${w.toFixed(0)}v${height.toFixed(0)}z`;
      x += w + (z() > 0.7 ? 6 : 0);
    }
    return `<path fill="${colour}" d="${d}"/>`;
  };
  let windows = '';
  for (let i = 0; i < 46; i++) {
    windows += `<rect x="${(z() * 400).toFixed(0)}" y="${(150 + z() * 34).toFixed(0)}" width="3" height="4" fill="${s}" opacity="${(0.35 + z() * 0.5).toFixed(2)}"/>`;
  }
  const landmark = {
    bruecke: `<path d="M60 188Q200 70 340 188" fill="none" stroke="${v}" stroke-width="7"/><path d="M40 128H360" stroke="${v}" stroke-width="6"/><path d="M100 128V158M140 128V132M200 128V128M260 128V132M300 128V158" stroke="${v}" stroke-width="3"/>`,
    kuppel: `<path fill="${v}" d="M150 190V130H250V190zM156 130a44 46 0 0 1 88 0zM198 88V62h4v26z"/>`,
    turm: `<path fill="${v}" d="M186 190V96l14-56 14 56v94zM250 190v-60l9-32 9 32v60z"/>`,
    vulkan: `<path fill="${hi}" d="M60 190 190 66q10 8 24 0L350 190z"/>`,
  }[art];
  const sun = `<circle cx="${(70 + z() * 260).toFixed(0)}" cy="${(50 + z() * 50).toFixed(0)}" r="${(14 + z() * 12).toFixed(0)}" fill="${s}" opacity="0.9"/>`;
  return `<svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="${gradient}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${o}"/><stop offset="0.8" stop-color="${u}"/></linearGradient></defs><rect width="400" height="240" fill="url(#${gradient})"/>${sun}${row(hi, 190, 18, 70, 26)}${landmark}${row(v, 192, 10, 42, 20)}${windows}<rect y="190" width="400" height="50" fill="${v}"/><path d="M0 204H400M30 216H370M80 228H320" stroke="${u}" stroke-width="2" opacity="0.45" stroke-dasharray="26 14"/></svg>`;
}

/** Picture of a weekend; `className` places it, for instance `thumbnail`. */
export function WeekendPicture({ id, className }: { id: string; className: string }) {
  const gradient = useId().replace(/:/g, '');
  return (
    <span className={className} dangerouslySetInnerHTML={{ __html: draw(id, `g${gradient}`) }} />
  );
}
