import {
  ballotSchema,
  chooseImageSchema,
  commonsImageSchema,
  destinationFindingSchema,
  destinationInputSchema,
  enterDestinationSchema,
  extendRoundSchema,
  shortlistSchema,
  shortlistTemplate,
  switchDestinationSchema,
  takeShortlistSchema,
  templateQuerySchema,
  templateSchema,
} from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '../../core/files.ts';
import {
  acceptRaw,
  contextOf,
  requestLang,
  rawBody,
  weekendParams,
  type ZodTypeProvider,
} from '../../core/http.ts';
import { getWeekend } from '../../core/weekends.ts';
import {
  castBallot,
  endRoundEarly,
  enterDestination,
  extendRound,
  startRound,
  switchDestination,
} from './rounds.ts';
import { addCommonsImage, chooseImage, readImage, startSearch, uploadImage } from './images.ts';
import {
  deleteDestination,
  discardPreview,
  setPreview,
  takeShortlist,
  updateDestination,
} from './shortlist.ts';
import { findingOf } from './view.ts';

const destinationParams = weekendParams.extend({ destinationId: z.string() });
const imageParams = destinationParams.extend({ imageId: z.string() });
const roundParams = weekendParams.extend({ roundId: z.string() });
const finding = { 200: destinationFindingSchema };

/** Destination finding (F4): shortlist with preview and pictures, rounds, own ballot, result. */
export const destinationRoutes: FastifyPluginAsync = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();
  acceptRaw(app, IMAGE_TYPES, MAX_IMAGE_BYTES);

  app.get(
    '/weekends/:weekendId/destination-finding',
    {
      config: {
        summary:
          'Shortlist, preview for organizers, rounds with results, own ballot only, decision (F4)',
      },
      schema: { params: weekendParams, response: finding },
    },
    async (request) => findingOf(contextOf(request), request.params.weekendId),
  );

  app.get(
    '/weekends/:weekendId/shortlist/template',
    {
      config: {
        summary: 'Request to an AI whose answer is a shortlist; count 20 by default (F4.9)',
      },
      schema: {
        params: weekendParams,
        querystring: templateQuerySchema,
        response: { 200: templateSchema },
      },
    },
    async (request) => {
      const weekend = getWeekend(contextOf(request), request.params.weekendId);
      return {
        text: shortlistTemplate(
          {
            count: request.query.count,
            persons: weekend.participants.length,
            startsOn: weekend.startsOn,
            endsOn: weekend.endsOn,
            conditions: null,
          },
          requestLang(request, request.query.lang),
        ),
      };
    },
  );

  app.put(
    '/weekends/:weekendId/shortlist/preview',
    {
      config: {
        summary:
          'Puts a shortlist in the JSON format into the preview and searches pictures (F4.1, F4.10, F4.11, F11.5)',
      },
      schema: { params: weekendParams, body: shortlistSchema, response: finding },
    },
    async (request) => {
      const ctx = contextOf(request);
      const ids = setPreview(ctx, request.params.weekendId, request.body);
      startSearch(ctx, request.params.weekendId, ids, request.log);
      return findingOf(ctx, request.params.weekendId);
    },
  );

  app.delete(
    '/weekends/:weekendId/shortlist/preview',
    {
      config: { summary: 'Discards the preview' },
      schema: { params: weekendParams, response: finding },
    },
    async (request) => discardPreview(contextOf(request), request.params.weekendId),
  );

  app.post(
    '/weekends/:weekendId/shortlist/take',
    {
      config: {
        summary:
          'Takes the preview as shortlist, replacing one without rounds; optionally starts the preliminary round (F4.1)',
      },
      schema: { params: weekendParams, body: takeShortlistSchema, response: finding },
    },
    async (request) =>
      takeShortlist(contextOf(request), request.params.weekendId, request.body.start),
  );

  app.put(
    '/weekends/:weekendId/destinations/:destinationId',
    {
      config: { summary: 'Changes every attribute of a destination (F4.10, F4.1)' },
      schema: { params: destinationParams, body: destinationInputSchema, response: finding },
    },
    async (request) => {
      const ctx = contextOf(request);
      const { weekendId, destinationId } = request.params;
      if (updateDestination(ctx, weekendId, destinationId, request.body)) {
        startSearch(ctx, weekendId, [destinationId], request.log);
      }
      return findingOf(ctx, weekendId);
    },
  );

  app.delete(
    '/weekends/:weekendId/destinations/:destinationId',
    {
      config: { summary: 'Removes a destination that is part of no round (F4.10)' },
      schema: { params: destinationParams, response: finding },
    },
    async (request) =>
      deleteDestination(contextOf(request), request.params.weekendId, request.params.destinationId),
  );

  app.put(
    '/weekends/:weekendId/destinations/:destinationId/image',
    {
      config: { summary: 'Chooses one of the pictures or none (F4.12, F4.13)' },
      schema: { params: destinationParams, body: chooseImageSchema, response: finding },
    },
    async (request) =>
      chooseImage(
        contextOf(request),
        request.params.weekendId,
        request.params.destinationId,
        request.body.imageId,
      ),
  );

  app.post(
    '/weekends/:weekendId/destinations/:destinationId/images',
    {
      config: {
        summary: 'Own picture as JPEG, PNG or WebP, 1280 px wide, chosen at once (F4.12)',
        binary: 'request',
      },
      schema: { params: destinationParams, response: finding },
    },
    async (request) =>
      uploadImage(
        contextOf(request),
        request.params.weekendId,
        request.params.destinationId,
        rawBody(request.body, 'image/jpeg, image/png, image/webp'),
        String(request.headers['content-type'] ?? '')
          .split(';')[0]!
          .trim(),
      ),
  );

  app.post(
    '/weekends/:weekendId/destinations/:destinationId/images/commons',
    {
      config: {
        summary:
          'Picture of Wikimedia Commons by the page of its file, with credit, chosen at once (F4.23)',
      },
      schema: { params: destinationParams, body: commonsImageSchema, response: finding },
    },
    async (request) =>
      addCommonsImage(
        contextOf(request),
        request.params.weekendId,
        request.params.destinationId,
        request.body.url,
      ),
  );

  app.get(
    '/weekends/:weekendId/destinations/:destinationId/images/:imageId',
    {
      config: { summary: 'Picture of a destination (F4.12)', binary: 'response' },
      schema: { params: imageParams },
    },
    async (request, reply) => {
      const { weekendId, destinationId, imageId } = request.params;
      const image = readImage(contextOf(request), weekendId, destinationId, imageId);
      return reply
        .header('content-type', image.type)
        .header('cache-control', 'private, max-age=31536000, immutable')
        .send(image.bytes);
    },
  );

  app.post(
    '/weekends/:weekendId/rounds',
    {
      config: {
        summary:
          'Starts the preliminary round with the shortlist, also again after no yes (F4.3, F4.21)',
      },
      schema: { params: weekendParams, response: finding },
    },
    async (request) => startRound(contextOf(request), request.params.weekendId),
  );

  app.put(
    '/weekends/:weekendId/rounds/:roundId/ballot',
    {
      config: {
        summary:
          'Saves the own ballot: answers, ranking with veto or picks; the last one ends the round (F4.3, F4.5, F4.14)',
      },
      schema: { params: roundParams, body: ballotSchema, response: finding },
    },
    async (request) =>
      castBallot(
        contextOf(request),
        request.params.weekendId,
        request.params.roundId,
        request.body,
      ),
  );

  app.patch(
    '/weekends/:weekendId/rounds/:roundId',
    {
      config: { summary: 'Moves the deadline to 20:00 on a later day (F4.7)' },
      schema: { params: roundParams, body: extendRoundSchema, response: finding },
    },
    async (request) =>
      extendRound(
        contextOf(request),
        request.params.weekendId,
        request.params.roundId,
        request.body.deadline,
      ),
  );

  app.post(
    '/weekends/:weekendId/rounds/:roundId/end',
    {
      config: { summary: 'Ends a round at once, missing votes abstain (F4.20)' },
      schema: { params: roundParams, response: finding },
    },
    async (request) =>
      endRoundEarly(contextOf(request), request.params.weekendId, request.params.roundId),
  );

  app.put(
    '/weekends/:weekendId/destination-finding/destination',
    {
      config: {
        summary:
          'Enters the destination after a preliminary round without yes or when found outside (F4.21, F2.4)',
      },
      schema: { params: weekendParams, body: enterDestinationSchema, response: finding },
    },
    async (request) => enterDestination(contextOf(request), request.params.weekendId, request.body),
  );

  app.post(
    '/weekends/:weekendId/destination-finding/switch',
    {
      config: {
        summary:
          'The destination cannot be booked: the next placed moves up, a tie starts a runoff (F4.19)',
      },
      schema: { params: weekendParams, body: switchDestinationSchema, response: finding },
    },
    async (request) =>
      switchDestination(contextOf(request), request.params.weekendId, request.body.reason),
  );
};
