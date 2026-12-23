import { allRows } from '../../db/database.ts';
import type { ServerModule } from '../index.ts';
import { getProgram } from './program.ts';
import { programRoutes } from './routes.ts';

/** Program and documents (F6): flights, hotels, excursions, sign-ups and documents. */
export const programModule: ServerModule = {
  name: 'program',
  routes: programRoutes,
  state: getProgram,
  fileReferences: (db) =>
    allRows<{ file_sha256: string }>(db, 'SELECT file_sha256 FROM program_document').map(
      (row) => row.file_sha256,
    ),
};
