import type { sharedEn } from './texts.en.ts';

export const sharedDe: typeof sharedEn = {
  shortlist: {
    nothing: 'Übernommen wird nichts.',
    json: 'Die Antwort ist kein lesbares JSON.',
    empty: 'Die Antwort enthält keine Liste «destinations» mit mindestens einem Ziel.',
    tooMany: (max) => `Die Antwort enthält mehr als ${max} Ziele.`,
    destination: (n, city) => `Ziel ${n}${city ? ` (${city})` : ''}`,
    field: (which, field, missing) =>
      `${which}: Das Feld «${field}» ${missing ? 'fehlt' : 'ist ungültig'}.`,
    template: {
      intro: (count) => `Ermittle ${count} Reiseziele für ein verlängertes Wochenende.`,
      constraints: (frame) => `Rahmenbedingungen: ${frame}.`,
      persons: (n) => `${n} Personen`,
      defaultConditions: 'Flugzeit, Budget und Schwerpunkt hier ergänzen',
      format:
        'Antworte nur mit JSON in diesem Format, ein Eintrag je Ziel in «destinations». Kosten in ganzen Franken pro Person, Flugzeit («hours») in Stunden, Abflughäfen («airports») als Flughafencodes; «dayTrips», «events» und «notes» dürfen leer sein.',
      example: {
        city: 'Stadt',
        country: 'Land',
        character: 'Charakter in wenigen Worten',
        summary: 'Ein bis zwei Sätze',
        airline: 'Airline',
        nightlife: 'Viertel, Bars und Clubs',
        foodAndDrink: 'Typisches Essen und Trinken, Tipps',
        dayTripDestination: 'Ausflugsziel',
        dayTripDescription: 'Was es dort gibt',
        dayTripTravel: 'Wie lange',
        weather: 'Wetter zum Termin',
        events: 'Anlässe vor Ort zum Termin, sonst leer',
        notes: 'Was zu beachten ist',
      },
    },
  },
  share: {
    datesExternal: (title) => `${title}: Der Termin wird ausserhalb der App gefunden.`,
    dates: (title) => `${title}: Die Terminumfrage läuft, bitte alle Vorschläge beantworten.`,
    responses: (title, from, to) => `${title} findet vom ${from} bis ${to} statt. Wer ist dabei?`,
    destination: (title) => `${title}: Die Zielfindung läuft, bitte abstimmen.`,
    destinationExternal: (title) => `${title}: Das Ziel wird ausserhalb der App gefunden.`,
    organisation: (title, destination) =>
      `${title}: Es geht nach ${destination}. Flug, Hotel und Ausflüge stehen im Programm.`,
    news: (title) => `${title}: Neuigkeiten in der App.`,
    settlement: (title) =>
      `${title}: Die Abrechnung steht. Offene Zahlungen bitte erledigen und abhaken.`,
  },
};
