import type { datesEn } from './dates.en.ts';

// German (Switzerland) texts of the area «dates», with the keys of the English file.
export const datesDe: typeof datesEn = {
  step: 'Terminfindung',
  answers: { yes: 'Ja', ifneeded: 'Wenn nötig', no: 'Nein' },
  notSent: 'noch nicht übertragen',
  open: 'Offen',
  person: 'Person',
  startEndMissing: 'Beginn und Ende fehlen.',
  endBeforeStart: 'Das Ende liegt vor dem Beginn.',
  addOption: {
    title: 'Vorschlag hinzufügen',
    submit: 'Hinzufügen',
    failure: 'Diesen Vorschlag gibt es schon, oder das Speichern ging nicht.',
    done: 'Vorschlag hinzugefügt',
  },
  external: {
    card: 'Datum des Weekends',
    use: 'Datum übernehmen',
    done: 'Datum übernommen',
    failure: 'Das Speichern ging nicht.',
  },
  fix: {
    title: 'Termin festlegen?',
    text: (range, pollConfirms) =>
      `${range} wird zum Datum des Weekends, die Umfrage endet. ${
        pollConfirms
          ? 'Jedes Ja gilt als Zusage, Wenn nötig als Vielleicht.'
          : 'Danach bestätigen alle ihre Teilnahme.'
      }`,
    action: 'Festlegen',
    done: 'Termin festgelegt',
  },
  unfix: {
    title: 'Termin aufheben?',
    text: (range) =>
      `${range} ist danach nicht mehr das Datum des Weekends, die Umfrage läuft mit allen Antworten weiter. Zusagen aus dem Festlegen gehen auf den Stand davor zurück, von Hand geänderte bleiben, gelten aber nur für diesen Termin.`,
    action: 'Aufheben',
    done: 'Termin aufgehoben',
  },
  remove: {
    title: 'Vorschlag löschen?',
    text: (range) => `${range} und die Antworten dazu werden gelöscht.`,
    label: (range) => `Vorschlag ${range} löschen`,
  },
  unfixedBy: (name, day) => `Termin aufgehoben von ${name} am ${day}`,
  isFixed: 'ist festgelegt.',
  empty: {
    title: 'Noch keine Vorschläge',
    organizer: 'Stell mehrere Termine zur Wahl, dann können alle antworten.',
    other: 'Sobald ein Organisator Termine zur Wahl stellt, kannst du antworten.',
  },
  mine: 'Meine Antwort',
  all: 'Alle Antworten',
  fixCard: 'Termin festlegen',
  fixHint: 'Beendet die Umfrage und setzt das Datum des Weekends.',
  refused: {
    title: 'Antwort zu einem Terminvorschlag',
    answer: (answer) => `Antwort: ${answer}`,
  },
};
