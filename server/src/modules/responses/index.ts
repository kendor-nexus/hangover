import type { ServerModule } from '../index.ts';
import { getResponses, progress, restorePoll, setResponse, takeOverPoll } from './responses.ts';
import { responseRoutes } from './routes.ts';

/** Responses (F5): answer and note per participant, takes over the date poll (F5.3). */
export const responseModule: ServerModule = {
  name: 'responses',
  routes: responseRoutes,
  progress,
  onDatesFixed: takeOverPoll,
  onDatesUnfixed: restorePoll,
  state: getResponses,
  mutations: {
    'responses.response': (ctx, weekendId, { personId, ...input }) => {
      setResponse(ctx, weekendId, personId, input);
    },
  },
};
