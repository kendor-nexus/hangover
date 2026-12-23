import type { PollAnswer } from '@hangover/shared';

// English texts of the area «dates» (docs/03-arch.md, Languages). The German file has the same keys.
export const datesEn = {
  /** Name of the step in the note «happens outside the app». */
  step: 'Finding the date',
  answers: { yes: 'Yes', ifneeded: 'If needed', no: 'No' } satisfies Record<PollAnswer, string>,
  notSent: 'not yet transferred',
  open: 'Open',
  person: 'Person',
  startEndMissing: 'Start and end are missing.',
  endBeforeStart: 'The end is before the start.',
  addOption: {
    title: 'Add option',
    submit: 'Add',
    failure: 'This option exists already, or saving failed.',
    done: 'Option added',
  },
  external: {
    card: 'Date of the weekend',
    use: 'Use date',
    done: 'Date set',
    failure: 'Saving failed.',
  },
  fix: {
    title: 'Fix the date?',
    text: (range: string, pollConfirms: boolean) =>
      `${range} becomes the date of the weekend, and the poll ends. ${
        pollConfirms
          ? 'Every yes counts as going, if needed as maybe.'
          : 'Then everyone confirms whether they are going.'
      }`,
    action: 'Fix',
    done: 'Date fixed',
  },
  unfix: {
    title: 'Unfix the date?',
    text: (range: string) =>
      `${range} is then no longer the date of the weekend, and the poll continues with all answers. Responses set when the date was fixed return to their previous state; responses changed by hand stay but apply only to this date.`,
    action: 'Unfix',
    done: 'Date unfixed',
  },
  remove: {
    title: 'Delete option?',
    text: (range: string) => `${range} and its answers will be deleted.`,
    label: (range: string) => `Delete option ${range}`,
  },
  isFixed: 'is fixed.',
  /** Above the reopened poll until a date is fixed again (F3.6). */
  unfixedBy: (name: string, day: string) => `Date unfixed by ${name} on ${day}`,
  empty: {
    title: 'No options yet',
    organizer: 'Offer several dates to choose from, then everyone can answer.',
    other: 'Once an organizer offers dates, you can answer.',
  },
  mine: 'My answer',
  all: 'All answers',
  fixCard: 'Fix the date',
  fixHint: 'Ends the poll and sets the date of the weekend.',
  /** Refused answer on the screen of queued orders. */
  refused: {
    title: 'Answer to a date option',
    answer: (answer: string) => `Answer: ${answer}`,
  },
};
