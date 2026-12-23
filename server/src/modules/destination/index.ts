import type { ServerModule } from '../index.ts';
import { allRows } from '../../db/database.ts';
import { endExpiredRounds, followVoters } from './rounds.ts';
import { destinationRoutes } from './routes.ts';
import { resumeSearches } from './images.ts';
import { progress } from './view.ts';

/** Destination finding (F4): shortlist, pictures, rounds and result. */
export const destinationModule: ServerModule = {
  name: 'destination',
  routes: destinationRoutes,
  progress,
  fileReferences: (db) =>
    allRows<{ file_sha256: string }>(db, 'SELECT file_sha256 FROM destination_image').map(
      (row) => row.file_sha256,
    ),
  everyMinute: (env) => {
    if (!endExpiredRounds(env)) env.log.error({}, 'checkpoint busy, deleted votes stay in the log');
    resumeSearches(env, env.log);
  },
  onParticipantsChanged: followVoters,
};
