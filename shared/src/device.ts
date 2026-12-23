import { z } from 'zod';

/**
 * Name of a session without a known system or browser, and of older sessions (F1.6): empty, so
 * that no language is stored; the UI shows its own text for it.
 */
export const UNKNOWN_DEVICE = '';
/** Fixed length of a device name in the database (docs/03-arch.md, Data model). */
export const DEVICE_NAME_MAX = 60;
/** Only the start of a user agent is read, so a long header costs nothing. */
const AGENT_MAX = 512;

// Order matters: iPhone and iPad say «like Mac OS X», Android says «Linux».
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/iPhone|iPod/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Macintosh|Mac OS X/, 'Mac'],
  [/Linux/, 'Linux'],
];

// Order matters: Edge and Samsung Internet say «Chrome», Chrome and Firefox on iOS «Safari».
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const first = (patterns: typeof SYSTEMS, agent: string) =>
  patterns.find(([pattern]) => pattern.test(agent))?.[1];

/**
 * Device name from the header User-Agent, such as «iPhone · Safari» (F1.6). Only this name is
 * stored, never the header itself (F1.6).
 */
export function deviceName(userAgent: string | undefined): string {
  const agent = (userAgent ?? '').slice(0, AGENT_MAX);
  const parts = [first(SYSTEMS, agent), first(BROWSERS, agent)].filter(Boolean);
  return parts.length ? parts.join(' · ').slice(0, DEVICE_NAME_MAX) : UNKNOWN_DEVICE;
}

/** A signed-in device of the person as listed (F1.6); never secret or checksum. */
const deviceSessionSchema = z.object({
  id: z.string(),
  deviceName: z.string(),
  createdAt: z.string(),
  /** Written with the extension of the session, so it is exact to a day (F1.2). */
  lastUsedAt: z.string(),
  /** The session of this request. */
  current: z.boolean(),
});
export type DeviceSession = z.infer<typeof deviceSessionSchema>;
export const deviceSessionListSchema = z.object({ sessions: z.array(deviceSessionSchema) });
