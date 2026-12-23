import type { responsesEn } from './responses.en.ts';

// German (Switzerland) texts of the area «responses», with the keys of the English file.
export const responsesDe: typeof responsesEn = {
  step: 'Abfrage der Zu- und Absagen',
  answers: { yes: 'Ja', maybe: 'Vielleicht', no: 'Nein' },
  notSent: 'noch nicht übertragen',
  badge: { yes: 'Dabei', no: 'Nicht dabei', maybe: 'Vielleicht', open: 'Offen' },
  proxy: {
    title: (name) => `Antwort von ${name}`,
    hint: 'Für Antworten, die ausserhalb der App eingegangen sind.',
    choice: 'Antwort',
  },
  note: 'Bemerkung',
  noDate: {
    title: 'Noch kein Termin',
    text: 'Zu- und Absagen sind möglich, sobald das Datum feststeht.',
  },
  mine: 'Meine Antwort',
  choice: 'Zu- oder Absage',
  all: 'Alle Antworten',
  counts: (yes, maybe, no) => `${yes} Ja · ${maybe} Vielleicht · ${no} Nein`,
  enterFor: (name) => `Antwort von ${name} eintragen`,
  refused: {
    title: (name) => `Zusage für ${name}`,
    answer: (answer) => `Antwort: ${answer}`,
    note: (note) => `Bemerkung: ${note}`,
  },
};
