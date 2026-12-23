import type { ResponseAnswer } from '@hangover/shared';

// English texts of the area «responses» (docs/03-arch.md, Languages). The German file has the same keys.
export const responsesEn = {
  /** Name of the step in the note «happens outside the app». */
  step: 'Collecting responses',
  answers: { yes: 'Yes', maybe: 'Maybe', no: 'No' } satisfies Record<ResponseAnswer, string>,
  notSent: 'not yet transferred',
  badge: { yes: 'Going', no: 'Not going', maybe: 'Maybe', open: 'Open' },
  proxy: {
    title: (name: string) => `Answer from ${name}`,
    hint: 'For answers that came in outside the app.',
    choice: 'Answer',
  },
  note: 'Note',
  noDate: {
    title: 'No date yet',
    text: 'Responses are possible once the date is set.',
  },
  mine: 'My answer',
  choice: 'Response',
  all: 'All answers',
  counts: (yes: number, maybe: number, no: number) => `${yes} yes · ${maybe} maybe · ${no} no`,
  enterFor: (name: string) => `Enter answer for ${name}`,
  /** Refused response on the screen of queued orders. */
  refused: {
    title: (name: string) => `Response for ${name}`,
    answer: (answer: string) => `Answer: ${answer}`,
    note: (note: string) => `Note: ${note}`,
  },
};
