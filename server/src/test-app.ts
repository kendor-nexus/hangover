import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Writable } from 'node:stream';
import type { TestContext } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.ts';
import { bootstrapAdmin } from './core/auth.ts';
import { BASE_URL, tokenOf } from './core/test-support.ts';
import type { Database } from './db/database.ts';
import { tempDir, testDatabase } from './db/test-db.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type TestAppOptions = {
  /** Version that /api/health reports; 1.0.0 unless given. */
  version?: string;
  baseUrl?: string;
  /** Folder of a built UI. */
  webRoot?: string;
  /** Keeps files in `filesDir`. */
  files?: boolean;
  /** Writes and offers backups in `backupDir` (N2). */
  backups?: boolean;
  /** Collects the log in `lines`. */
  log?: boolean;
  /** Routes only the test needs, added before the app starts. */
  routes?: (app: FastifyInstance) => void;
  /** Listens on a free port of 127.0.0.1, for clients that need the network. */
  listen?: boolean;
};

export type TestApp = {
  app: FastifyInstance;
  db: Database;
  /** Files and backups, side by side in a throwaway folder; the app uses them only if asked. */
  filesDir: string;
  backupDir: string;
  /** Port when listening, otherwise 0. */
  port: number;
  /** Log lines when `log` is on. */
  lines: string[];
};

/**
 * API tests: the app with its own database, called without network unless `listen` is on
 * (docs/04-impl.md, Tests in the code). It lives next to the app so that store tests never load it.
 */
export async function testApp(t: TestContext, over: TestAppOptions = {}): Promise<TestApp> {
  const db = testDatabase(t);
  const root = tempDir(t, 'hangover-app-');
  const filesDir = path.join(root, 'files');
  const backupDir = path.join(root, 'backups');
  const lines: string[] = [];
  const logStream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  const app = await buildApp({
    version: over.version ?? '1.0.0',
    db,
    baseUrl: over.baseUrl ?? BASE_URL,
    timeZone: 'Europe/Zurich',
    webRoot: over.webRoot,
    filesDir: over.files ? filesDir : undefined,
    backupDir: over.backups ? backupDir : undefined,
    ...(over.log ? { logger: true, logStream } : {}),
  });
  t.after(() => app.close());
  over.routes?.(app);
  let port = 0;
  if (over.listen) {
    await app.listen({ host: '127.0.0.1', port: 0 });
    port = (app.server.address() as AddressInfo).port;
  }
  return { app, db, filesDir, backupDir, port, lines };
}

/** Session cookie from the Set-Cookie header of a sign-in, ready for the Cookie header. */
export const cookieOf = (setCookie: unknown) => String(setCookie).split(';')[0]!;

/** Signs in with the secret of an invitation link, optionally from a named device (F1.6). */
export async function signInWith(
  app: FastifyInstance,
  token: string,
  agent?: string,
): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/invite/session',
    payload: { token },
    headers: agent ? { 'user-agent': agent } : {},
  });
  assert.equal(response.statusCode, 200, 'sign-in');
  return cookieOf(response.headers['set-cookie']);
}

/** Signs in as the administrator with the link of the first start. */
export const signInAdmin = (app: FastifyInstance, db: Database, agent?: string) =>
  signInWith(app, bootstrapAdmin(db, new Date())!, agent);

/** Person created by the administrator; `token` is the secret of her invitation link. */
export async function invitePerson(app: FastifyInstance, admin: string, name: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/persons',
    headers: { cookie: admin },
    payload: { name },
  });
  assert.equal(response.statusCode, 201, `person ${name}`);
  const created = response.json() as { person: { id: string }; inviteUrl: string };
  return { id: created.person.id, token: tokenOf(created.inviteUrl) };
}

/** Person created by the administrator and signed in with her link. */
export async function addPerson(app: FastifyInstance, admin: string, name: string) {
  const { id, token } = await invitePerson(app, admin, name);
  return { id, cookie: await signInWith(app, token) };
}

/**
 * Calls with the caller first: a session cookie, `Bearer <secret>` for a key, or null without
 * sign-in. The body is the parsed JSON, `{}` for an empty answer; any other answer throws, unless
 * `files` lets files through with `{}` as body and their content in `raw`.
 */
export const callerOf =
  (app: FastifyInstance, o: { files?: boolean } = {}) =>
  async (cookie: string | null, method: string, url: string, payload?: unknown) => {
    const response = await app.inject({
      method: method as 'GET',
      url,
      headers: !cookie ? {} : cookie.startsWith('Bearer ') ? { authorization: cookie } : { cookie },
      payload: payload as Json | undefined,
    });
    const empty = response.statusCode === 204 || response.rawPayload.length === 0;
    const json = String(response.headers['content-type']).startsWith('application/json');
    return {
      status: response.statusCode,
      body: (empty || (o.files && !json) ? {} : response.json()) as Json,
      raw: response.rawPayload,
      headers: response.headers,
    };
  };

export type CallOptions = {
  cookie?: string;
  /** Secret of a key, sent as bearer. */
  key?: string;
  payload?: unknown;
  headers?: Record<string, string>;
  /** User agent, from which the app names the device (F1.6). */
  agent?: string;
};

/** Calls that return the whole response; a cookie, a key or both identify the caller. */
export const injectorOf =
  (app: FastifyInstance) =>
  (method: string, url: string, o: CallOptions = {}) =>
    app.inject({
      method: method as 'GET',
      url,
      payload: o.payload as object,
      headers: {
        ...(o.cookie ? { cookie: o.cookie } : {}),
        ...(o.key ? { authorization: `Bearer ${o.key}` } : {}),
        ...(o.agent ? { 'user-agent': o.agent } : {}),
        ...o.headers,
      },
    });
