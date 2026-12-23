import { texts } from '../../i18n/index.tsx';
import type { LocalEffect, OrderText } from '../../sync/local.ts';

/** A refused answer in words (F10.8). */
export const answerText: OrderText<'dates.answer'> = (payload) => {
  const t = texts().dates;
  return { title: t.refused.title, lines: [t.refused.answer(t.answers[payload.answer])] };
};

/** Own answer to a proposal, shown before the server has it (F3.2, F10.3). */
export const answerLocally: LocalEffect<'dates.answer'> = (modules, payload, personId) => ({
  ...modules,
  dates: {
    ...modules.dates,
    options: modules.dates.options.map((o) =>
      o.id !== payload.optionId
        ? o
        : {
            ...o,
            answers: [
              ...o.answers.filter((a) => a.personId !== personId),
              { personId, answer: payload.answer },
            ],
          },
    ),
  },
});
