import { createHash } from 'node:crypto';

/** Methods that change nothing; all others need JSON and the own origin (docs/03-arch.md, API). */
export const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Hashes of the scripts embedded in index.html, for `script-src`. */
function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(
    // Browsers hash the text as parsed, and the HTML parser turns CR LF into LF.
    ([, body]) =>
      `'sha256-${createHash('sha256').update(body!.replace(/\r\n?/g, '\n')).digest('base64')}'`,
  );
}

/** Content-Security-Policy of every response (docs/03-arch.md, API). */
function contentSecurityPolicy(scriptHashes: readonly string[]): string {
  return [
    "default-src 'self'",
    // WebAssembly for libheif, which reads HEIC photos in browsers that cannot (F8.4); no eval.
    ["script-src 'self' 'wasm-unsafe-eval'", ...scriptHashes].join(' '),
    "style-src 'self'",
    // Pictures of destinations come from the API, which loaded them from Wikimedia (F4.12).
    "img-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** One year; no includeSubDomains, no preload (docs/03-arch.md, API). */
const STRICT_TRANSPORT_SECURITY = 'max-age=31536000';

/** Headers of every response besides X-Robots-Tag; HSTS only in production (BASE_URL with https). */
export function securityHeaders(indexHtml: string | null, baseUrl: string): Record<string, string> {
  return {
    ...(baseUrl.startsWith('https')
      ? { 'strict-transport-security': STRICT_TRANSPORT_SECURITY }
      : {}),
    'content-security-policy': contentSecurityPolicy(
      indexHtml ? inlineScriptHashes(indexHtml) : [],
    ),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Origins that may change data: that of BASE_URL; with http (development) also localhost. */
export function originAllowed(baseUrl: string): (origin: string) => boolean {
  const own = new URL(baseUrl).origin;
  const development = own.startsWith('http:');
  return (origin) => {
    if (origin === own) return true;
    if (!development || !URL.canParse(origin)) return false;
    const url = new URL(origin);
    return url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  };
}

/** Failed sign-in attempts of an address before it waits (docs/03-arch.md, API). */
export const SIGN_IN_FAILURES = 30;
const SIGN_IN_WINDOW_MS = 15 * 60_000;

export type AttemptLimiter = {
  /** Seconds the address still has to wait, 0 if it may try. */
  waitSeconds(address: string, now: number): number;
  failed(address: string, now: number): void;
};

/** Counts failed attempts per address in memory, in fixed windows from the first failure. */
export function attemptLimiter(
  limit = SIGN_IN_FAILURES,
  windowMs = SIGN_IN_WINDOW_MS,
): AttemptLimiter {
  const failures = new Map<string, { count: number; until: number }>();
  const current = (address: string, now: number) => {
    const entry = failures.get(address);
    if (entry && entry.until <= now) failures.delete(address);
    return entry && entry.until > now ? entry : undefined;
  };
  return {
    waitSeconds(address, now) {
      const entry = current(address, now);
      return entry && entry.count >= limit ? Math.ceil((entry.until - now) / 1000) : 0;
    },
    failed(address, now) {
      if (failures.size > 10_000) {
        for (const [key, entry] of failures) if (entry.until <= now) failures.delete(key);
      }
      const entry = current(address, now);
      if (entry) entry.count += 1;
      else failures.set(address, { count: 1, until: now + windowMs });
    },
  };
}
