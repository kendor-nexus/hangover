/** Texts of the shared package that reach the user: messages, the request to an AI, the share text. */
export const sharedEn = {
  shortlist: {
    nothing: 'Nothing is taken over.',
    json: 'The answer is not readable JSON.',
    empty: 'The answer contains no list "destinations" with at least one destination.',
    tooMany: (max: number) => `The answer contains more than ${max} destinations.`,
    destination: (n: number, city: string | null) => `Destination ${n}${city ? ` (${city})` : ''}`,
    field: (which: string, field: string, missing: boolean) =>
      `${which}: The field "${field}" ${missing ? 'is missing' : 'is invalid'}.`,
    template: {
      intro: (count: number) => `Find ${count} travel destinations for a long weekend.`,
      constraints: (frame: string) => `Constraints: ${frame}.`,
      persons: (n: number) => `${n} people`,
      defaultConditions: 'add flight time, budget and focus here',
      format:
        'Answer only with JSON in this format, one entry per destination in "destinations". Costs in whole francs per person, flight time ("hours") in hours, departure airports ("airports") as airport codes; "dayTrips", "events" and "notes" may be empty.',
      example: {
        city: 'City',
        country: 'Country',
        character: 'Character in a few words',
        summary: 'One or two sentences',
        airline: 'Airline',
        nightlife: 'Neighborhoods, bars and clubs',
        foodAndDrink: 'Typical food and drink, tips',
        dayTripDestination: 'Day trip destination',
        dayTripDescription: 'What is there',
        dayTripTravel: 'How long it takes',
        weather: 'Weather at the date',
        events: 'Events on site at the date, otherwise empty',
        notes: 'What to keep in mind',
      },
    },
  },
  share: {
    datesExternal: (title: string) => `${title}: The date is being found outside the app.`,
    dates: (title: string) => `${title}: The date poll is running, please answer all options.`,
    responses: (title: string, from: string, to: string) =>
      `${title} takes place from ${from} to ${to}. Who is going?`,
    destination: (title: string) => `${title}: Destination finding is running, please vote.`,
    destinationExternal: (title: string) =>
      `${title}: The destination is being found outside the app.`,
    organisation: (title: string, destination: string | null) =>
      `${title}: We are going to ${destination}. Flight, hotel and excursions are in the program.`,
    news: (title: string) => `${title}: News in the app.`,
    settlement: (title: string) =>
      `${title}: The settlement is ready. Please make the open payments and check them off.`,
  },
};
