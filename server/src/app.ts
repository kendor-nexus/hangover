import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type RouteOptions } from 'fastify';
import { decodedPath, isAppPage } from '@hangover/shared/pages';
import { authRoutes } from './core/auth-routes.ts';
import { expiredAccessJob } from './core/auth.ts';
import { backupRoutes } from './core/backup-routes.ts';
import { backupJob } from './core/backup.ts';
import type { Env } from './core/context.ts';
import { docsRoutes } from './core/docs.ts';
import { healthRoutes } from './core/health.ts';
import { keyRoutes } from './core/key-routes.ts';
import {
  authHook,
  errorHandler,
  serializerCompiler,
  sessionCookieName,
  validatorCompiler,
} from './core/http.ts';
import { personRoutes } from './core/person-routes.ts';
import { attemptLimiter, securityHeaders } from './core/security.ts';
import { syncRoutes } from './core/sync-routes.ts';
import type { StatePart } from './core/sync.ts';
import { weekendRoutes } from './core/weekend-routes.ts';
import { fileStore } from './core/files.ts';
import { removeOrphanFiles } from './core/orphans.ts';
import type { Database } from './db/database.ts';
import { fakeExternal, type External } from './external/index.ts';
import { startJobs, type JobEnv } from './jobs/scheduler.ts';
import type { ApiCall } from './mcp/api.ts';
import { mcpRoutes } from './mcp/server.ts';
import { listStamp } from './modules/expenses/categories.ts';
import { modules } from './modules/index.ts';

export type AppOptions = {
  version: string;
  db: Database;
  /** Address in invitation links and shared texts (BASE_URL). */
  baseUrl: string;
  /** Time zone of the calendar day (TZ). */
  timeZone: string;
  /** Folder of the built UI; without it the server only answers /api. */
  webRoot?: string;
  /** Folder for files such as pictures; without it the server keeps none. */
  filesDir?: string;
  /** Folder of the daily backups; without it the server writes and offers none (N2). */
  backupDir?: string;
  /** External services; without them the fakes answer (docs/03-arch.md, External services). */
  external?: External;
  /** Runs the jobs of the modules every minute (main.ts). */
  jobs?: boolean;
  logger?: boolean;
  /** Where the log goes when `logger` is on; standard output by default. */
  logStream?: NodeJS.WritableStream;
};

export async function buildApp({
  version,
  db,
  baseUrl,
  timeZone,
  webRoot,
  filesDir,
  backupDir,
  external = fakeExternal(),
  jobs = false,
  logger = false,
  logStream,
}: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger && {
      ...(logStream ? { stream: logStream } : {}),
      serializers: {
        req: (req: { method?: string; url?: string }) => ({ method: req.method, url: req.url }),
      },
    },
    // Exactly one reverse proxy in front of the app: the client is the last entry of X-Forwarded-For.
    trustProxy: (_address: string, hop: number) => hop === 0,
  });
  const env: Env = {
    db,
    baseUrl,
    timeZone,
    progress: modules.flatMap((m) => (m.progress ? [m.progress] : [])),
    datesFixed: modules.flatMap((m) => (m.onDatesFixed ? [m.onDatesFixed] : [])),
    datesUnfixed: modules.flatMap((m) => (m.onDatesUnfixed ? [m.onDatesUnfixed] : [])),
    participantsChanged: modules.flatMap((m) =>
      m.onParticipantsChanged ? [m.onParticipantsChanged] : [],
    ),
    beforeClose: modules.flatMap((m) => (m.beforeClose ? [m.beforeClose] : [])),
    files: fileStore(filesDir ?? null),
    external,
  };
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  // Bodies only as JSON: a text/plain POST needs no preflight in the browser (docs/03-arch.md, API).
  app.removeContentTypeParser('text/plain');

  const routes: RouteOptions[] = [];
  app.addHook('onRoute', (route) => {
    routes.push(route);
  });
  const hasWeb = Boolean(webRoot && existsSync(webRoot));
  const indexHtml = path.join(webRoot ?? '', 'index.html');
  const headers = securityHeaders(
    hasWeb && existsSync(indexHtml) ? readFileSync(indexHtml, 'utf8') : null,
    baseUrl,
  );
  // Search engines index no page of the app (N3); security headers (docs/03-arch.md, API).
  // Browsers keep no answer of the API; data stay in the local state, which signing out deletes.
  // As for the sign-in, the route decides, so /%61pi/me is kept no more than /api/me.
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-robots-tag', 'noindex, nofollow');
    reply.headers(headers);
    const route = request.routeOptions.url ?? decodedPath(request.url.split('?')[0]!);
    if (route.startsWith('/api/') && !reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
    return payload;
  });
  app.decorateRequest('auth', null);
  app.decorateRequest('ctx', null);
  const limiter = attemptLimiter();
  app.addHook('onRequest', authHook(env, limiter));
  // Unknown links and codes count against the address; valid ones and other routes do not.
  app.addHook('onResponse', async (request, reply) => {
    if (request.routeOptions.config?.signIn && [400, 404].includes(reply.statusCode)) {
      limiter.failed(request.ip, Date.now());
    }
  });

  await app.register(healthRoutes, { prefix: '/api', version });
  await app.register(authRoutes, { prefix: '/api', ...env });
  await app.register(personRoutes, { prefix: '/api', ...env });
  await app.register(keyRoutes, { prefix: '/api' });
  await app.register(weekendRoutes, { prefix: '/api', ...env });
  await app.register(backupRoutes, { prefix: '/api', ...env, backupDir: backupDir ?? null });
  for (const module of modules) {
    await app.register(module.routes, { prefix: '/api' });
  }
  await app.register(syncRoutes, {
    prefix: '/api',
    states: modules.flatMap((m): StatePart[] =>
      m.state ? [[m.name as StatePart[0], m.state]] : [],
    ),
    mutations: Object.assign({}, ...modules.map((m) => m.mutations ?? {})),
    after: modules.flatMap((m) => (m.afterMutation ? [m.afterMutation] : [])),
    lists: listStamp,
  });
  // The MCP server reaches the data only through the API, in this process (docs/03-arch.md, MCP).
  const callApi: ApiCall = async ({ method, url, body, authorization }) => {
    const response = await app.inject({
      method,
      url,
      headers: { authorization },
      ...(body === undefined ? {} : { payload: body as object }),
    });
    const type = String(response.headers['content-type'] ?? '');
    return {
      status: response.statusCode,
      body: type.startsWith('application/json') ? response.json() : null,
    };
  };
  await app.register(mcpRoutes, { version, api: callApi });
  await app.register(docsRoutes, {
    prefix: '/api',
    routes,
    version,
    cookieName: sessionCookieName(baseUrl),
  });

  if (jobs) {
    let stop = () => {};
    const references = modules.flatMap((m) => (m.fileReferences ? [m.fileReferences] : []));
    const everyMinute = [
      ...modules.flatMap((m) => (m.everyMinute ? [m.everyMinute] : [])),
      // Files no module names any more (N9).
      (jobEnv: JobEnv) => void removeOrphanFiles(jobEnv, references),
      // Expired sessions and login codes, once a day (F1.7).
      expiredAccessJob(),
    ];
    if (backupDir) everyMinute.push(backupJob(backupDir));
    app.addHook('onReady', async () => {
      stop = startJobs(everyMinute, { ...env, log: app.log });
    });
    app.addHook('onClose', async () => stop());
  }

  if (hasWeb) {
    await app.register(fastifyStatic, { root: webRoot!, wildcard: false });
  }
  // Only the pages of the app get the index.html of the UI; every other path is not found.
  app.setNotFoundHandler((request, reply) => {
    const url = decodedPath(request.url.split('?')[0]!);
    if (hasWeb && request.method === 'GET' && isAppPage(url)) {
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not_found' });
  });
  return app;
}
