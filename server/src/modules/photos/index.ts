import { allRows } from '../../db/database.ts';
import type { ServerModule } from '../index.ts';
import { getPhotos } from './photos.ts';
import { photoRoutes } from './routes.ts';

/** Photos (F8): originals with two previews from the device, gallery, download and deleting. */
export const photoModule: ServerModule = {
  name: 'photos',
  routes: photoRoutes,
  state: getPhotos,
  fileReferences: (db) =>
    allRows<{ sha256: string }>(
      db,
      `SELECT original_sha256 AS sha256 FROM photo
       UNION SELECT thumb_sha256 FROM photo UNION SELECT preview_sha256 FROM photo`,
    ).map((row) => row.sha256),
};
