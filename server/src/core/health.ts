import { healthSchema, type Health } from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';

/** Pipeline and container ask it without sign-in (docs/06-cicd.md). */
export const healthRoutes: FastifyPluginAsync<{ version: string }> = async (app, { version }) => {
  app.get(
    '/health',
    {
      config: { public: true, summary: 'Server runs, with its version' },
      schema: { response: { 200: healthSchema } },
    },
    async (): Promise<Health> => ({ status: 'ok', version }),
  );
};
