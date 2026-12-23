import {
  attendanceSchema,
  DOCUMENT_TYPES,
  documentQuerySchema,
  MAX_DOCUMENT_BYTES,
  programItemInputSchema,
  programOverviewSchema,
} from '@hangover/shared';
import type { FastifyError, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  acceptRaw,
  contextOf,
  errorHandler,
  rawBody,
  sendFile,
  weekendParams,
  type ZodTypeProvider,
} from '../../core/http.ts';
import {
  addItem,
  deleteDocument,
  deleteItem,
  getProgram,
  putDocument,
  readDocument,
  setAttendance,
  updateItem,
} from './program.ts';

const MAX_DOCUMENT_BODY_BYTES = MAX_DOCUMENT_BYTES + 1024 * 1024;
const itemParams = weekendParams.extend({ itemId: z.string() });
const documentParams = weekendParams.extend({ documentId: z.string() });
const overview = { 200: programOverviewSchema };

/** Program, sign-ups and documents (F6); files only after the check of the rights (F6.7). */
export const programRoutes: FastifyPluginAsync = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();
  // The parser takes more than the limit, so putDocument refuses a document over 20 MB with its
  // reason; whatever is larger still names the reason instead of a bare 413 (F6.3).
  acceptRaw(app, DOCUMENT_TYPES, MAX_DOCUMENT_BODY_BYTES);
  app.setErrorHandler((error: FastifyError, request, reply) =>
    error.code === 'FST_ERR_CTP_BODY_TOO_LARGE'
      ? reply.code(400).send({ error: 'validation', reason: 'too_large', field: 'file' })
      : errorHandler(error, request, reply),
  );

  app.get(
    '/weekends/:weekendId/program',
    {
      config: {
        summary: 'Program with sign-ups and the documents the person may read, who lacks one (F6)',
      },
      schema: { params: weekendParams, response: overview },
    },
    async (request) => getProgram(contextOf(request), request.params.weekendId),
  );

  app.post(
    '/weekends/:weekendId/program/items',
    {
      config: { summary: 'Adds a flight, hotel or excursion; organizers only (F6.1)' },
      schema: {
        params: weekendParams,
        body: programItemInputSchema,
        response: { 201: programOverviewSchema },
      },
    },
    async (request, reply) =>
      reply.code(201).send(addItem(contextOf(request), request.params.weekendId, request.body)),
  );

  app.put(
    '/weekends/:weekendId/program/items/:itemId',
    {
      config: { summary: 'Changes an item of the program; organizers only (F6.1)' },
      schema: { params: itemParams, body: programItemInputSchema, response: overview },
    },
    async (request) =>
      updateItem(contextOf(request), request.params.weekendId, request.params.itemId, request.body),
  );

  app.delete(
    '/weekends/:weekendId/program/items/:itemId',
    {
      config: {
        summary: 'Deletes an item with its sign-ups and documents; organizers only (F6.1)',
      },
      schema: { params: itemParams, response: overview },
    },
    async (request) =>
      deleteItem(contextOf(request), request.params.weekendId, request.params.itemId),
  );

  app.put(
    '/weekends/:weekendId/program/items/:itemId/attendance',
    {
      config: { summary: 'Own sign-up for or off an excursion (F6.4)' },
      schema: { params: itemParams, body: attendanceSchema, response: overview },
    },
    async (request) =>
      setAttendance(
        contextOf(request),
        request.params.weekendId,
        request.params.itemId,
        request.body.attending,
      ),
  );

  app.post(
    '/weekends/:weekendId/program/items/:itemId/documents',
    {
      config: {
        summary:
          'Document as PDF, JPEG, PNG or WebP, up to 20 MB: for all, or with personId for one person, replacing hers (F6.3, F6.6)',
        binary: 'request',
      },
      schema: {
        params: itemParams,
        querystring: documentQuerySchema,
        response: { 201: programOverviewSchema },
      },
    },
    async (request, reply) => {
      const { title, personId } = request.query;
      return reply
        .code(201)
        .send(
          putDocument(
            contextOf(request),
            request.params.weekendId,
            request.params.itemId,
            personId === undefined ? { title } : { title, personId },
            rawBody(request.body, DOCUMENT_TYPES.join(', ')),
          ),
        );
    },
  );

  app.delete(
    '/weekends/:weekendId/program/documents/:documentId',
    {
      config: { summary: 'Deletes a document (F6.3, F6.6)' },
      schema: { params: documentParams, response: overview },
    },
    async (request) =>
      deleteDocument(contextOf(request), request.params.weekendId, request.params.documentId),
  );

  app.get(
    '/weekends/:weekendId/program/documents/:documentId/file',
    {
      config: {
        summary: 'File of a document, only for who may read it (F6.7)',
        binary: 'response',
      },
      schema: { params: documentParams },
    },
    async (request, reply) =>
      sendFile(
        reply,
        readDocument(contextOf(request), request.params.weekendId, request.params.documentId),
      ),
  );
};
