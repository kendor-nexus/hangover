/**
 * Causes the server names when it refuses to take the shortlist or start a round (F4.1). The
 * server throws these messages and the app maps them to its texts by the same constants, so a
 * changed wording cannot break the mapping. The keys are the keys of the texts
 * `destination.refused` of the app.
 */
export const DESTINATION_REFUSALS = {
  noPreview: 'There is no shortlist in the preview',
  roundStarted: 'A round has started; only single destinations can change',
  decided: 'A destination of the shortlist is the one of the weekend',
  external: 'The destination is found outside the app',
  notNow: 'A preliminary round starts only from the shortlist or after no yes',
  needTwo: 'A round starts only with at least two voters',
  fewDestinations: 'Fewer than two destinations can be booked',
} as const;

export type DestinationRefusal = keyof typeof DESTINATION_REFUSALS;

/** The key of a refusal by the message of the server, or `undefined` for any other message. */
export function destinationRefusalOf(
  message: string | null | undefined,
): DestinationRefusal | undefined {
  return (Object.keys(DESTINATION_REFUSALS) as DestinationRefusal[]).find(
    (key) => DESTINATION_REFUSALS[key] === message,
  );
}

/**
 * Cause the server names when it refuses a personal document of a person who is not signed up
 * for the excursion (F6.6); the app shows its own text for it.
 */
export const PERSONAL_DOCUMENT_REFUSED =
  'Personal documents for an excursion only for signed-up people';
