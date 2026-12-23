import { createReadStream } from 'node:fs';
import type {
  FastifyError,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  FastifySchemaCompiler,
  FastifySerializerCompiler,
  FastifyTypeProvider,
} from 'fastify';
import { dayIn, isLang, langOf, type Lang } from '@hangover/shared';
import { z, type ZodType } from 'zod';
import { authenticate, SESSION_DAYS, type Authenticated } from './auth.ts';
import type { Context, Env } from './context.ts';
import { AppError, forbidden, tooManyRequests, unauthorized, validation } from './errors.ts';
import { authenticateKey, type KeyAuthenticated } from './keys.ts';
import { originAllowed, SAFE_METHODS, type AttemptLimiter } from './security.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Signed-in device of the request, null without a valid session. */
    auth: Authenticated | null;
    /** Key of an AI the request came with (F11.3); then `auth` stays null. */
    key: KeyAuthenticated | null;
    /** Store context of the signed-in person. */
    ctx: Context | null;
  }
  interface FastifyContextConfig {
    /** Reachable without sign-in (F1.3). */
    public?: boolean;
    /** Sign-in with a link or code: failed attempts count per address (docs/03-arch.md, API). */
    signIn?: boolean;
    /** Hands out access or concerns the session: keys are refused (docs/02-spec.md, F11.4). */
    session?: boolean;
    /** One line for /api/docs. */
    summary?: string;
    /** Takes or returns a picture instead of JSON, for /api/docs. */
    binary?: 'request' | 'response';
    /** Returns a file as a stream of this content type, for /api/docs. */
    download?: string;
  }
}

/** Route schemas are zod schemas: requests are parsed with them, responses stripped to them. */
export interface ZodTypeProvider extends FastifyTypeProvider {
  validator: this['schema'] extends ZodType ? z.output<this['schema']> : unknown;
  serializer: this['schema'] extends ZodType ? z.input<this['schema']> : unknown;
}

export const validatorCompiler: FastifySchemaCompiler<ZodType> =
  ({ schema }) =>
  (data) => {
    const result = schema.safeParse(data);
    return result.success ? { value: result.data } : { error: result.error };
  };

/** Only fields of the response schema leave the server, nothing more. */
export const serializerCompiler: FastifySerializerCompiler<ZodType> =
  ({ schema }) =>
  (data) =>
    JSON.stringify(schema.parse(data));

/**
 * Raw content of a route with its own content types. The app accepts JSON on every route, and a
 * request may come without content; both are refused with a reason (docs/03-arch.md, API).
 */
export function rawBody(body: unknown, expected: string): Buffer {
  if (!Buffer.isBuffer(body)) {
    throw validation('wrong_content_type', `Send the content as ${expected}`, 'body');
  }
  return body;
}

/**
 * Takes requests of these content types whole as bytes, up to `limit`; the route reads them with
 * `rawBody` (docs/03-arch.md, API).
 */
export function acceptRaw(
  app: FastifyInstance,
  types: string | readonly string[],
  limit: number,
): void {
  app.addContentTypeParser(
    typeof types === 'string' ? types : [...types],
    { parseAs: 'buffer', bodyLimit: limit },
    (_request, body, done) => done(null, body),
  );
}

/** Path of the routes of one weekend. */
export const weekendParams = z.object({ weekendId: z.string() });

/**
 * Answers with a file only for the requesting person: a small one read whole, a large one as a
 * stream from the folder, so memory stays small and other requests go on (N10).
 */
export function sendFile(
  reply: FastifyReply,
  file: { type: string; bytes: Buffer } | { type: string; size: number; file: string },
): FastifyReply {
  reply.header('content-type', file.type);
  if ('bytes' in file) return reply.header('cache-control', 'private, no-store').send(file.bytes);
  return reply
    .header('content-length', file.size)
    .header('cache-control', 'private, no-store')
    .send(createReadStream(file.file));
}

/** Error format of docs/03-arch.md: status and `{ error: <code> }`. */
export function errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof AppError) {
    // A refused input names its reason and field, and its message where it is meant for the person,
    // such as the difference of the payers (F7.12); a conflict names its reason, which a device
    // shows with a refused order (F10.8).
    if (error.code === 'validation') {
      return reply.code(400).send({
        error: 'validation',
        reason: error.reason ?? 'invalid',
        field: error.field,
        ...(error.shown ? { message: error.message } : {}),
      });
    }
    if (error.code === 'conflict') {
      return reply.code(409).send({ error: 'conflict', message: error.message });
    }
    return reply.code(error.statusCode).send({ error: error.code });
  }
  const status = error.statusCode ?? 500;
  if (status === 400)
    return reply.code(400).send({ error: 'validation', reason: 'invalid', message: error.message });
  if (status < 500) return reply.code(status).send({ error: 'bad_request' });
  request.log.error(error);
  return reply.code(500).send({ error: 'internal' });
}

const SESSION_COOKIE = 'hangover_session';
/** Address of the MCP server (docs/03-arch.md, MCP). */
const MCP_PATH = '/mcp';
const SESSION_SECONDS = SESSION_DAYS * 86_400;

/** With https the cookie carries `__Host-`, so no other subdomain can set it; it requires Secure. */
export const sessionCookieName = (baseUrl: string) =>
  baseUrl.startsWith('https:') ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** Session cookie (docs/03-arch.md, Sign-in); `Secure` when BASE_URL uses https. */
export function setSessionCookie(
  reply: FastifyReply,
  env: Env,
  token: string,
  maxAgeSeconds: number,
) {
  const secure = env.baseUrl.startsWith('https:') ? '; Secure' : '';
  reply.header(
    'set-cookie',
    `${sessionCookieName(env.baseUrl)}=${token}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure}`,
  );
}

/**
 * Deletes the session cookie; a cookie this request renewed is dropped first, so the answer
 * carries exactly one (docs/03-arch.md, API).
 */
export function clearSessionCookie(reply: FastifyReply, env: Env) {
  reply.removeHeader('set-cookie');
  setSessionCookie(reply, env, '', 0);
}

export const sessionToken = (request: FastifyRequest, env: Env) =>
  readCookie(request.headers.cookie, sessionCookieName(env.baseUrl));

const BEARER = /^Bearer +(\S+)$/i;

/**
 * Signs the request in from its cookie or the key of an AI; API routes without `public` need one,
 * `/mcp` needs a key (F1.3, F11.3). Whether a route belongs to the API is decided by the route
 * Fastify matched to the decoded address, never by the raw address (`/%61pi/docs` is `/api/docs`).
 * Changes from another origin are refused, and an address with too many failed sign-ins waits
 * (docs/03-arch.md, API).
 */
export function authHook(env: Env, limiter: AttemptLimiter) {
  const allowed = originAllowed(env.baseUrl);
  const contextFor = (
    request: FastifyRequest,
    auth: { actor: Context['actor'] },
    now: Date,
    viaKey: boolean,
  ): Context => {
    const query = (request.query as { lang?: unknown } | undefined)?.lang;
    return {
      ...env,
      actor: auth.actor,
      now,
      today: dayIn(now, env.timeZone),
      ...(viaKey ? { viaKey } : {}),
      lang: requestLang(request, isLang(query) ? query : undefined),
    };
  };
  const wait = (request: FastifyRequest, reply: FastifyReply) => {
    const seconds = limiter.waitSeconds(request.ip, Date.now());
    if (seconds === 0) return;
    reply.header('retry-after', String(seconds));
    throw tooManyRequests();
  };
  return async (request: FastifyRequest, reply: FastifyReply) => {
    request.auth = null;
    request.key = null;
    request.ctx = null;
    const origin = request.headers.origin;
    if (!SAFE_METHODS.has(request.method) && origin !== undefined && !allowed(origin)) {
      throw forbidden();
    }
    const config = request.routeOptions.config;
    if (config?.signIn) wait(request, reply);
    const url = request.routeOptions.url;
    if (request.is404 || !url) return;
    const api = url.startsWith('/api/');
    if (!api && url !== MCP_PATH) return;
    const now = new Date();
    const authorization = request.headers.authorization;
    if (authorization !== undefined) {
      // Only the key counts, a cookie sent along does not; unknown keys count as failures.
      wait(request, reply);
      const secret = BEARER.exec(authorization)?.[1];
      const key = secret ? authenticateKey(env.db, secret, now) : null;
      if (!key) {
        limiter.failed(request.ip, Date.now());
        throw unauthorized();
      }
      if (config?.session) throw forbidden();
      if (api && key.access === 'read' && !SAFE_METHODS.has(request.method)) {
        throw new AppError(403, 'forbidden', 'This key may only read');
      }
      request.key = key;
      request.ctx = contextFor(request, key, now, true);
      return;
    }
    if (!api) throw unauthorized();
    const token = sessionToken(request, env);
    const auth = token ? authenticate(env.db, token, now) : null;
    if (auth && token) {
      request.auth = auth;
      request.ctx = contextFor(request, auth, now, false);
      if (auth.renewedUntil) setSessionCookie(reply, env, token, SESSION_SECONDS);
      return;
    }
    if (config?.public) return;
    throw unauthorized();
  };
}

/** Language of a request (F12.4): the query parameter `lang`, else Accept-Language, else English. */
export function requestLang(request: FastifyRequest, lang?: Lang): Lang {
  return lang ?? langOf(request.headers['accept-language']);
}

/** Store context of a route that requires sign-in. */
export function contextOf(request: FastifyRequest): Context {
  if (!request.ctx) throw unauthorized();
  return request.ctx;
}
