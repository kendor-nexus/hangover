import {
  deviceName,
  deviceSessionListSchema,
  inviteInfoSchema,
  inviteTokenSchema,
  loginCodeInputSchema,
  loginCodeSchema,
  meSchema,
} from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  deleteSession,
  issueLoginCode,
  issueLoginCodeForInvite,
  listSessions,
  readInvite,
  signInWithCode,
  signInWithInvite,
  signOut,
  type SignIn,
} from './auth.ts';
import type { Env } from './context.ts';
import { notFound } from './errors.ts';
import {
  clearSessionCookie,
  contextOf,
  sessionToken,
  setSessionCookie,
  type ZodTypeProvider,
} from './http.ts';

/** Invitation link, login code, session, signed-in devices (F1.1 to F1.6). */
export const authRoutes: FastifyPluginAsync<Env> = async (base, env) => {
  const app = base.withTypeProvider<ZodTypeProvider>();

  const startSession = (reply: Parameters<typeof setSessionCookie>[0], signIn: SignIn | null) => {
    if (!signIn) throw notFound('Invitation or code');
    const seconds = Math.round((Date.parse(signIn.expiresAt) - Date.now()) / 1000);
    setSessionCookie(reply, env, signIn.token, seconds);
    return { person: signIn.person };
  };

  app.post(
    '/auth/invite',
    {
      config: {
        public: true,
        signIn: true,
        summary: 'Name for the page of an invitation link; signs nobody in (F1.1)',
      },
      schema: { body: inviteTokenSchema, response: { 200: inviteInfoSchema } },
    },
    async (request) =>
      readInvite(env.db, request.body.token) ?? Promise.reject(notFound('Invitation')),
  );

  app.post(
    '/auth/invite/session',
    {
      config: {
        public: true,
        signIn: true,
        summary: 'Signs this device in with an invitation link (F1.1, F1.2, F1.6)',
      },
      schema: { body: inviteTokenSchema, response: { 200: meSchema } },
    },
    async (request, reply) =>
      startSession(
        reply,
        signInWithInvite(
          env.db,
          request.body.token,
          new Date(),
          deviceName(request.headers['user-agent']),
        ),
      ),
  );

  app.post(
    '/auth/invite/code',
    {
      config: {
        public: true,
        signIn: true,
        summary: 'Login code from the page of an invitation link (F1.5)',
      },
      schema: { body: inviteTokenSchema, response: { 200: loginCodeSchema } },
    },
    async (request) =>
      issueLoginCodeForInvite(env.db, request.body.token, new Date()) ??
      Promise.reject(notFound('Invitation')),
  );

  app.post(
    '/auth/code',
    {
      config: {
        session: true,
        summary: 'Login code for the app on the home screen, from a signed-in device (F1.5)',
      },
      schema: { response: { 200: loginCodeSchema } },
    },
    async (request) => issueLoginCode(env.db, request.auth!, contextOf(request).now),
  );

  app.post(
    '/auth/code/session',
    {
      config: {
        public: true,
        signIn: true,
        summary: 'Signs the app on the home screen in with a login code (F1.5, F1.6)',
      },
      schema: { body: loginCodeInputSchema, response: { 200: meSchema } },
    },
    async (request, reply) =>
      startSession(
        reply,
        signInWithCode(
          env.db,
          request.body.code,
          new Date(),
          deviceName(request.headers['user-agent']),
        ),
      ),
  );

  app.post(
    '/auth/logout',
    { config: { session: true, summary: 'Signs this device out' } },
    async (request, reply) => {
      contextOf(request);
      signOut(env.db, sessionToken(request, env)!);
      clearSessionCookie(reply, env);
      return reply.code(204).send();
    },
  );

  app.get(
    '/auth/sessions',
    {
      config: {
        session: true,
        summary: 'Signed-in devices of the person, this one marked as current (F1.6)',
      },
      schema: { response: { 200: deviceSessionListSchema } },
    },
    async (request) => ({
      sessions: listSessions(env.db, request.auth!, contextOf(request).now),
    }),
  );

  app.delete(
    '/auth/sessions/:sessionId',
    {
      config: {
        session: true,
        summary:
          'Signs one own device out; its next request answers 401, the own one acts as logout (F1.6)',
      },
      schema: { params: z.object({ sessionId: z.string() }) },
    },
    async (request, reply) => {
      contextOf(request);
      const device = request.auth!;
      if (!deleteSession(env.db, device, request.params.sessionId)) throw notFound('Session');
      if (request.params.sessionId === device.sessionId) clearSessionCookie(reply, env);
      return reply.code(204).send();
    },
  );

  app.get(
    '/me',
    {
      config: { summary: 'Signed-in person, or the person a key acts for (F11.3)' },
      schema: { response: { 200: meSchema } },
    },
    async (request) => {
      contextOf(request);
      return { person: (request.auth ?? request.key)!.person };
    },
  );
};
