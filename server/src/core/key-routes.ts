import { apiKeyListSchema, createdKeySchema, createKeySchema } from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { contextOf, type ZodTypeProvider } from './http.ts';
import { createKey, deleteKey, listKeys } from './keys.ts';

/** Keys for AI access, only with a session of the administrator (F11.3, F11.4). */
export const keyRoutes: FastifyPluginAsync = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/keys',
    {
      config: { session: true, summary: 'Keys for AI access with rights and last use (F11.3)' },
      schema: { response: { 200: apiKeyListSchema } },
    },
    async (request) => ({ keys: listKeys(contextOf(request)) }),
  );

  app.post(
    '/keys',
    {
      config: {
        session: true,
        summary:
          'Creates a key acting for the administrator; its secret is shown this once (F11.3)',
      },
      schema: { body: createKeySchema, response: { 201: createdKeySchema } },
    },
    async (request, reply) => reply.code(201).send(createKey(contextOf(request), request.body)),
  );

  app.delete(
    '/keys/:keyId',
    {
      config: { session: true, summary: 'Deletes a key; API and MCP refuse it at once (F11.4)' },
      schema: { params: z.object({ keyId: z.string() }) },
    },
    async (request, reply) => {
      deleteKey(contextOf(request), request.params.keyId);
      return reply.code(204).send();
    },
  );
};
