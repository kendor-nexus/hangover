import {
  dateRangeSchema,
  datesOverviewSchema,
  fixDateSchema,
  pollAnswerBodySchema,
  weekendDetailSchema,
} from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { contextOf, weekendParams, type ZodTypeProvider } from '../../core/http.ts';
import {
  addOption,
  answerOption,
  enterDates,
  fixOption,
  getDates,
  removeOption,
  unfixDate,
} from './dates.ts';

const optionParams = weekendParams.extend({ optionId: z.string() });

/** Date poll: proposals, answers, fixing and the date found outside (F3, F2.4). */
export const dateRoutes: FastifyPluginAsync = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/weekends/:weekendId/dates',
    {
      config: { summary: 'Date proposals with the answers of all participants (F3.1, F3.4)' },
      schema: { params: weekendParams, response: { 200: datesOverviewSchema } },
    },
    async (request) => getDates(contextOf(request), request.params.weekendId),
  );

  app.post(
    '/weekends/:weekendId/dates/options',
    {
      config: { summary: 'Adds a date proposal to the poll; organizers only (F3.1)' },
      schema: {
        params: weekendParams,
        body: dateRangeSchema,
        response: { 201: datesOverviewSchema },
      },
    },
    async (request, reply) =>
      reply.code(201).send(addOption(contextOf(request), request.params.weekendId, request.body)),
  );

  app.delete(
    '/weekends/:weekendId/dates/options/:optionId',
    {
      config: { summary: 'Deletes a date proposal with its answers while the poll runs' },
      schema: { params: optionParams, response: { 200: datesOverviewSchema } },
    },
    async (request) =>
      removeOption(contextOf(request), request.params.weekendId, request.params.optionId),
  );

  app.put(
    '/weekends/:weekendId/dates/options/:optionId/answer',
    {
      config: { summary: 'Own answer to a date proposal: yes, ifneeded or no (F3.2)' },
      schema: {
        params: optionParams,
        body: pollAnswerBodySchema,
        response: { 200: datesOverviewSchema },
      },
    },
    async (request) =>
      answerOption(
        contextOf(request),
        request.params.weekendId,
        request.params.optionId,
        request.body.answer,
      ),
  );

  app.post(
    '/weekends/:weekendId/dates/fix',
    {
      config: {
        summary:
          'Fixes a proposal as date of the weekend and ends the poll; answers become responses if set (F3.3, F5.3)',
      },
      schema: {
        params: weekendParams,
        body: fixDateSchema,
        response: { 200: weekendDetailSchema },
      },
    },
    async (request) =>
      fixOption(contextOf(request), request.params.weekendId, request.body.optionId),
  );

  app.delete(
    '/weekends/:weekendId/dates/fix',
    {
      config: {
        summary:
          'Cancels the fixed date at the responses step, or at the destination step with the destination finding outside; the poll runs again, responses taken over return to their state before (F3.5)',
      },
      schema: { params: weekendParams, response: { 200: weekendDetailSchema } },
    },
    async (request) => unfixDate(contextOf(request), request.params.weekendId),
  );

  app.put(
    '/weekends/:weekendId/dates',
    {
      config: { summary: 'Enters the date found outside the app; organizers only (F2.4)' },
      schema: {
        params: weekendParams,
        body: dateRangeSchema,
        response: { 200: weekendDetailSchema },
      },
    },
    async (request) => enterDates(contextOf(request), request.params.weekendId, request.body),
  );
};
