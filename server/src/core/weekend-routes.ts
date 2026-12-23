import {
  createWeekendSchema,
  participantRoleSchema,
  updateWeekendSchema,
  weekendDetailSchema,
  weekendListSchema,
  weekendProposalSchema,
} from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Env } from './context.ts';
import { contextOf, weekendParams, type ZodTypeProvider } from './http.ts';
import {
  closeWeekend,
  createWeekend,
  getWeekend,
  listWeekends,
  proposeWeekend,
  removeParticipant,
  setParticipant,
  updateWeekend,
} from './weekends.ts';

const memberParams = weekendParams.extend({ personId: z.string() });
/** Language of the share text (F12.4); without it the header Accept-Language decides. */
const langQuery = z.object({ lang: z.enum(['en', 'de']).optional() });

/** Weekends, their participants and their archive (F2). */
export const weekendRoutes: FastifyPluginAsync<Env> = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/weekends',
    {
      config: {
        summary: 'Weekends of the person, all for the administrator, with state (F2.8, F2.12)',
      },
      schema: { response: { 200: weekendListSchema } },
    },
    async (request) => ({ weekends: listWeekends(contextOf(request)) }),
  );

  app.post(
    '/weekends',
    {
      config: {
        summary:
          'Creates a weekend; missing participants and settings come from the last one (F2.11)',
      },
      schema: { body: createWeekendSchema, response: { 201: weekendDetailSchema } },
    },
    async (request, reply) => reply.code(201).send(createWeekend(contextOf(request), request.body)),
  );

  app.get(
    '/weekends/proposal',
    {
      config: {
        summary: 'Participants, organizers and settings proposed for a new weekend (F2.11)',
      },
      schema: { response: { 200: weekendProposalSchema } },
    },
    async (request) => proposeWeekend(contextOf(request)),
  );

  app.get(
    '/weekends/:weekendId',
    {
      config: {
        summary:
          'Weekend with participants, current step, missing persons and share text (F2.5, F9.1)',
      },
      schema: {
        params: weekendParams,
        querystring: langQuery,
        response: { 200: weekendDetailSchema },
      },
    },
    async (request) => getWeekend(contextOf(request), request.params.weekendId),
  );

  app.patch(
    '/weekends/:weekendId',
    {
      config: { summary: 'Changes title and the flow of each step, in the app or outside' },
      schema: {
        params: weekendParams,
        body: updateWeekendSchema,
        response: { 200: weekendDetailSchema },
      },
    },
    async (request) => updateWeekend(contextOf(request), request.params.weekendId, request.body),
  );

  app.put(
    '/weekends/:weekendId/participants/:personId',
    {
      config: {
        summary: 'Adds a participant or sets the role; organizers only by the administrator',
      },
      schema: {
        params: memberParams,
        body: participantRoleSchema,
        response: { 200: weekendDetailSchema },
      },
    },
    async (request) =>
      setParticipant(
        contextOf(request),
        request.params.weekendId,
        request.params.personId,
        request.body.role,
      ),
  );

  app.delete(
    '/weekends/:weekendId/participants/:personId',
    {
      config: { summary: 'Removes a participant from the weekend' },
      schema: { params: memberParams, response: { 200: weekendDetailSchema } },
    },
    async (request) =>
      removeParticipant(contextOf(request), request.params.weekendId, request.params.personId),
  );

  app.post(
    '/weekends/:weekendId/close',
    {
      config: { summary: 'Moves a weekend in settlement to the archive (F2.6)' },
      schema: { params: weekendParams, response: { 200: weekendDetailSchema } },
    },
    async (request) => closeWeekend(contextOf(request), request.params.weekendId),
  );
};
