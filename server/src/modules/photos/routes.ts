import {
  MAX_PHOTO_FRAME_BYTES,
  PHOTO_FRAME_TYPE,
  photoOverviewSchema,
  photoVariantSchema,
  safeFileName,
} from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  acceptRaw,
  contextOf,
  rawBody,
  sendFile,
  weekendParams,
  type ZodTypeProvider,
} from '../../core/http.ts';
import { deletePhoto, getPhotos, putPhoto, readPhoto } from './photos.ts';

const photoParams = weekendParams.extend({ photoId: z.string() });
const fileParams = photoParams.extend({ variant: photoVariantSchema });
const overview = { 200: photoOverviewSchema };

const EXTENSION: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
};

/** `attachment` with the name the device gave, in the plain and the UTF-8 form (RFC 6266). */
function attachment(name: string, type: string): string {
  const clean = safeFileName(name, `foto${EXTENSION[type] ?? ''}`);
  const plain = clean.replace(/[^\x20-\x7e]/g, '_');
  return `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

/** Photos of a weekend (F8); files only after the check of the rights (F6.7). */
export const photoRoutes: FastifyPluginAsync = async (base) => {
  const app = base.withTypeProvider<ZodTypeProvider>();
  acceptRaw(app, PHOTO_FRAME_TYPE, MAX_PHOTO_FRAME_BYTES);

  app.get(
    '/weekends/:weekendId/photos',
    {
      config: { summary: 'Photos of the weekend, the newest first (F8.1)' },
      schema: { params: weekendParams, response: overview },
    },
    async (request) => getPhotos(contextOf(request), request.params.weekendId),
  );

  app.post(
    '/weekends/:weekendId/photos',
    {
      config: {
        summary:
          'Photo with both previews as application/x-hangover-photo: length and JSON of width, height and name; length and bytes of the small and the large preview (WebP or JPEG); then the original as JPEG, PNG, WebP or HEIC up to 30 MB, unchanged. From the first day of the weekend on (F8.1, F8.2, F8.5)',
        binary: 'request',
      },
      schema: { params: weekendParams, response: { 201: photoOverviewSchema } },
    },
    async (request, reply) => {
      const frame = rawBody(request.body, PHOTO_FRAME_TYPE);
      return reply.code(201).send(putPhoto(contextOf(request), request.params.weekendId, frame));
    },
  );

  app.delete(
    '/weekends/:weekendId/photos/:photoId',
    {
      config: { summary: 'Deletes a photo: who uploaded it, and organizers (F8.6)' },
      schema: { params: photoParams, response: overview },
    },
    async (request) =>
      deletePhoto(contextOf(request), request.params.weekendId, request.params.photoId),
  );

  app.get(
    '/weekends/:weekendId/photos/:photoId/:variant',
    {
      config: {
        summary:
          'File of a photo: original (as download, F8.3), preview (2048 px) or thumb (480 px), for participants (F6.7)',
        binary: 'response',
      },
      schema: { params: fileParams },
    },
    async (request, reply) => {
      const { weekendId, photoId, variant } = request.params;
      const file = readPhoto(contextOf(request), weekendId, photoId, variant);
      if (variant === 'original')
        reply.header('content-disposition', attachment(file.name, file.type));
      return sendFile(reply, file);
    },
  );
};
