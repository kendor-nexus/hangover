/**
 * Rights of the roles in docs/02-spec.md (Users and access). This table is the only place
 * they are defined: the server checks it in every store function, the UI only hides controls.
 */

export type WeekendRole = 'participant' | 'organizer';

/** Signed-in person on whose behalf a request acts. */
export type Actor = { personId: string; isAdmin: boolean };

/** Lowest level an action needs: any signed-in person, participant, organizer, administrator. */
type Level = 'person' | 'participant' | 'organizer' | 'admin';

export const RIGHTS = {
  /** Names of the persons of the own weekends (F2.12). */
  'person.list': 'person',
  /** Names of all persons, to pick participants: organizers of any weekend (F2.12). */
  'person.listAll': 'organizer',
  /** Add and rename persons, create and replace invitation links. */
  'person.manage': 'admin',
  /**
   * Set or withdraw the administrator flag. It hands out access, so only a signed-in device does it,
   * never a key (F11.3, F11.4); see SESSION_ONLY.
   */
  'person.grant': 'admin',
  'weekend.create': 'admin',
  'weekend.read': 'participant',
  /** Title and the flow of each step, in the app or outside. */
  'weekend.update': 'organizer',
  /** Add and remove participants. */
  'weekend.participants': 'organizer',
  /** Decide who organizes the weekend. */
  'weekend.organizers': 'admin',
  'weekend.close': 'organizer',
  /** Propose and delete dates, fix one, enter the date when the step runs outside (F3, F2.4). */
  'dates.manage': 'organizer',
  /** Answer the date poll for oneself (F3.2). */
  'dates.answer': 'participant',
  /** Answer the weekend for oneself (F5.1). */
  'response.answer': 'participant',
  /** Enter the answers of others, also when the step runs outside (F5.1, F2.4). */
  'response.proxy': 'organizer',
  /** Paste, take and change the shortlist and the pictures of its destinations (F4.1, F4.10, F4.12). */
  'destination.manage': 'organizer',
  /** Start, extend and end rounds, enter the destination after no yes or when found outside, move to the next (F2.4, F4.7, F4.19 to F4.21). */
  'round.manage': 'organizer',
  /** Vote after a confirmation; who may vote follows participation and confirmation, also during a round (D1). */
  'round.vote': 'participant',
  /** Add, change and delete items of the program (F6.1). */
  'program.manage': 'organizer',
  /** Sign oneself up for or off an excursion (F6.4). */
  'program.attend': 'participant',
  /** Documents for all of the weekend (F6.3). */
  'document.shared': 'organizer',
  /** Personal document of oneself (F6.6). */
  'document.own': 'participant',
  /** Personal documents of others, and reading them (F6.6, F6.7). */
  'document.others': 'organizer',
  /** Enter expenses and payments, tick off settlement payments, add categories (F7.1, F7.8, F7.13, F7.14). */
  'expense.create': 'participant',
  /** Change or delete expenses and payments a person neither entered nor paid (docs/02-spec.md, Users and access). */
  'expense.others': 'organizer',
  /** Enter and change the rates of a weekend (F7.6, F7.7). */
  'rate.manage': 'organizer',
  /** Keep the list of categories of expenses for all weekends (F7.22). */
  'category.manage': 'admin',
  /** Create, list and delete keys for AI access, which act on behalf of their creator (F11.3, F11.4). */
  'key.manage': 'admin',
  /** Read the last backup and the directory of the files, for the copy at home (N2a). */
  'backup.read': 'admin',
  /** Upload photos (F8.1). */
  'photo.add': 'participant',
  /** Delete a photo one uploaded oneself (F8.6). */
  'photo.own': 'participant',
  /** Delete the photos of others (F8.6). */
  'photo.others': 'organizer',
} as const satisfies Record<string, Level>;

export type Action = keyof typeof RIGHTS;

/**
 * Actions that hand out access: a key never performs them, whatever rights its person has, so that
 * a deleted key leaves no access behind (F11.4). Replacing a link and handling keys are separate
 * routes that refuse every key themselves (`session` in their route settings); the flag shares its
 * routes with renaming and creating a person, which a key may do without it, so the table holds
 * this rule and the store functions check it through `can()` with `viaKey`.
 */
export const SESSION_ONLY: readonly Action[] = ['person.grant'];

const RANK: Record<Level, number> = { person: 0, participant: 1, organizer: 2, admin: 3 };

function levelOf(actor: Actor, role: WeekendRole | null): Level {
  if (actor.isAdmin) return 'admin';
  return role ?? 'person';
}

/**
 * Whether the actor may perform the action; `role` is the actor's role in the weekend concerned
 * (null outside any weekend), `viaKey` tells that a key of an AI sends the request instead of a
 * signed-in device. Both are required, so that no caller forgets the key and SESSION_ONLY holds
 * everywhere; the device itself always passes false.
 */
export function can(
  actor: Actor,
  action: Action,
  role: WeekendRole | null,
  viaKey: boolean,
): boolean {
  if (viaKey && SESSION_ONLY.includes(action)) return false;
  return RANK[levelOf(actor, role)] >= RANK[RIGHTS[action]];
}
