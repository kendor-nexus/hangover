import { mutationResultSchema, mutationSchema, weekendSnapshotSchema } from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AfterMutationHook, MutationHandlers } from './context.ts';
import { contextOf, weekendParams, type ZodTypeProvider } from './http.ts';
import { applyMutation, readSnapshot, type ListStamp, type StatePart } from './sync.ts';

export type SyncOptions = {
  states: readonly StatePart[];
  mutations: MutationHandlers;
  after: readonly AfterMutationHook[];
  /** Stamp of the lists for all weekends; a device with another one loads the whole state. */
  lists?: ListStamp;
};

/** An order may carry a receipt as picture in base64 (F10.2). */
const MAX_ORDER_BYTES = 4 * 1024 * 1024;

/** Sync of the devices: whole state of a weekend and orders of their queues (F10.3). */
export const syncRoutes: FastifyPluginAsync<SyncOptions> = async (
  base,
  { states, mutations, after, lists },
) => {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/weekends/:weekendId/snapshot',
    {
      config: {
        summary:
          'Whole state of a weekend for the device; with since equal to the version and the same stamp of the lists only both',
      },
      schema: {
        params: weekendParams,
        querystring: z.object({
          since: z.coerce.number().int().optional(),
          lists: z.string().max(64).optional(),
        }),
        response: { 200: weekendSnapshotSchema },
      },
    },
    async (request) =>
      readSnapshot(
        contextOf(request),
        request.params.weekendId,
        request.query.since,
        states,
        lists && { lists: request.query.lists, stamp: lists },
      ),
  );

  app.post(
    '/weekends/:weekendId/mutations',
    {
      config: {
        summary:
          'Carries out an order from the queue of a device once; a known id is only confirmed (F10.3)',
      },
      bodyLimit: MAX_ORDER_BYTES,
      schema: {
        params: weekendParams,
        body: mutationSchema,
        response: { 200: mutationResultSchema },
      },
    },
    async (request) => {
      const ctx = contextOf(request);
      const { weekendId } = request.params;
      const result = applyMutation(ctx, weekendId, request.body, mutations);
      if (!result.duplicate) {
        for (const hook of after) {
          await hook(ctx, weekendId, request.body.type).catch((error: unknown) =>
            request.log.error({ err: error }, 'after an order'),
          );
        }
      }
      return result;
    },
  );
};
