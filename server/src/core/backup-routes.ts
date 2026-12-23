import { Readable } from 'node:stream';
import { backupInfoSchema, fileListSchema } from '@hangover/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { fileDirectory, isBackupStale, latestBackup, locateFile } from './backup.ts';
import type { Env } from './context.ts';
import { contextOf, sendFile, type ZodTypeProvider } from './http.ts';

const params = z.object({ sha256: z.string() });

/** Rows as JSON text, one at a time, so a long list never sits in memory whole. */
function* filesJson(rows: Iterable<unknown>): Generator<string> {
  yield '{"files":[';
  let first = true;
  for (const row of rows) {
    yield (first ? '' : ',') + JSON.stringify(row);
    first = false;
  }
  yield ']}';
}

/**
 * Last backup and directory of the files, for the copy at home (N2, N2a). The right `backup.read`
 * belongs to the signed-in person of the request; a key plugs in there.
 */
export const backupRoutes: FastifyPluginAsync<Env & { backupDir: string | null }> = async (
  base,
  { backupDir },
) => {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/backup',
    {
      config: { summary: 'Day, size and time of the last backup, stale after two days (N2, N2b)' },
      schema: { response: { 200: backupInfoSchema } },
    },
    async (request) => {
      const ctx = contextOf(request);
      const { last } = latestBackup(ctx, backupDir);
      return { ...last, stale: isBackupStale(last.createdAt, ctx.now) };
    },
  );

  app.get(
    '/backup/file',
    {
      config: {
        summary: 'The last backup as a database file, streamed (N2)',
        download: 'application/vnd.sqlite3',
      },
    },
    async (request, reply) => {
      const { last, file } = latestBackup(contextOf(request), backupDir);
      reply.header('content-disposition', `attachment; filename="${last.name}"`);
      return sendFile(reply, { type: 'application/vnd.sqlite3', size: last.size, file });
    },
  );

  app.get(
    '/files',
    {
      config: { summary: 'Directory of all files with checksum, type and size, streamed (N2)' },
      // The stream skips the serializer; the schema describes what it carries for /api/docs.
      schema: { response: { 200: fileListSchema } },
    },
    async (request, reply) => {
      const rows = fileDirectory(contextOf(request));
      return reply
        .header('content-type', 'application/json; charset=utf-8')
        .send(Readable.from(filesJson(rows)) as never);
    },
  );

  app.get(
    '/files/:sha256',
    {
      config: {
        summary: 'One file by its checksum, streamed (N2)',
        download: 'application/octet-stream',
      },
      schema: { params },
    },
    async (request, reply) =>
      sendFile(reply, locateFile(contextOf(request), request.params.sha256)),
  );
};
