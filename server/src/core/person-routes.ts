import {
  createdPersonSchema,
  createPersonSchema,
  inviteLinkSchema,
  personListSchema,
  personSchema,
  updatePersonSchema,
} from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Env } from './context.ts';
import { contextOf, type ZodTypeProvider } from './http.ts';
import { createPerson, listPersons, replaceInvite, updatePerson } from './persons.ts';

const params = z.object({ personId: z.string() });

/** Persons and invitation links (F1.4, rights table). */
export const personRoutes: FastifyPluginAsync<Env> = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/persons',
    {
      config: { summary: 'All persons; devices and invitation only for the administrator' },
      schema: { response: { 200: personListSchema } },
    },
    async (request) => ({ persons: listPersons(contextOf(request)) }),
  );

  app.post(
    '/persons',
    {
      config: { session: true, summary: 'Adds a person with an invitation link, shown this once' },
      schema: { body: createPersonSchema, response: { 201: createdPersonSchema } },
    },
    async (request, reply) => reply.code(201).send(createPerson(contextOf(request), request.body)),
  );

  app.patch(
    '/persons/:personId',
    {
      config: {
        summary: 'Renames a person or sets the administrator flag; the flag not with a key (F11.4)',
      },
      schema: { params, body: updatePersonSchema, response: { 200: personSchema } },
    },
    async (request) => updatePerson(contextOf(request), request.params.personId, request.body),
  );

  app.post(
    '/persons/:personId/invite',
    {
      config: {
        session: true,
        summary:
          'Creates or replaces the invitation link; the old one and its devices are locked (F1.4)',
      },
      schema: { params, response: { 200: inviteLinkSchema } },
    },
    async (request) => ({ url: replaceInvite(contextOf(request), request.params.personId) }),
  );
};
