import { responsesOverviewSchema, setResponseSchema } from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { contextOf, weekendParams, type ZodTypeProvider } from '../../core/http.ts';
import { getResponses, setResponse } from './responses.ts';

const personParams = weekendParams.extend({ personId: z.string() });

/** Responses (F5). */
export const responseRoutes: FastifyPluginAsync = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/weekends/:weekendId/responses',
    {
      config: { summary: 'Answers of all participants and the number per answer (F5.2)' },
      schema: { params: weekendParams, response: { 200: responsesOverviewSchema } },
    },
    async (request) => getResponses(contextOf(request), request.params.weekendId),
  );

  app.patch(
    '/weekends/:weekendId/responses/:personId',
    {
      config: {
        summary:
          'Sets answer (yes, maybe, no) and note of a person; for oneself, organizers for others (F5.1)',
      },
      schema: {
        params: personParams,
        body: setResponseSchema,
        response: { 200: responsesOverviewSchema },
      },
    },
    async (request) =>
      setResponse(
        contextOf(request),
        request.params.weekendId,
        request.params.personId,
        request.body,
      ),
  );
};
