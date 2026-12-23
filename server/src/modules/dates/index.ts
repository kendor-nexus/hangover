import type { ServerModule } from '../index.ts';
import { answerOption, getDates, progress } from './dates.ts';
import { dateRoutes } from './routes.ts';

/** Date poll (F3): date proposals, poll and fixing. */
export const dateModule: ServerModule = {
  name: 'dates',
  routes: dateRoutes,
  progress,
  state: getDates,
  mutations: {
    'dates.answer': (ctx, weekendId, { optionId, answer }) => {
      answerOption(ctx, weekendId, optionId, answer);
    },
  },
};
