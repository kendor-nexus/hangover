import { countResponses } from '@hangover/shared';
import { texts } from '../../i18n/index.tsx';
import type { LocalEffect, OrderText } from '../../sync/local.ts';

/** A refused response in words (F10.8). */
export const respondText: OrderText<'responses.response'> = (payload, name) => {
  const t = texts().responses;
  return {
    title: t.refused.title(name(payload.personId)),
    lines: [
      ...(payload.answer ? [t.refused.answer(t.answers[payload.answer])] : []),
      ...(payload.note ? [t.refused.note(payload.note)] : []),
    ],
  };
};

/** Answer and note of a person, shown before the server has them (F5.1, F10.3). */
export const respondLocally: LocalEffect<'responses.response'> = (modules, payload) => {
  const responses = modules.responses.responses.map((r) =>
    r.personId !== payload.personId
      ? r
      : {
          ...r,
          answer: payload.answer === undefined ? r.answer : payload.answer,
          note: payload.note === undefined ? r.note : payload.note,
        },
  );
  return { ...modules, responses: { responses, counts: countResponses(responses) } };
};
