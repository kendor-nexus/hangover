import type {
  Actor,
  Lang,
  MutationPayload,
  MutationType,
  PollAnswer,
  WeekendModules,
  WeekendState,
} from '@hangover/shared';
import type { Database } from '../db/database.ts';
import type { External } from '../external/index.ts';
import type { FileStore } from './files.ts';

/** What a module reports about a weekend (docs/03-arch.md, Components). */
export type ModuleProgress = {
  /** The destination module has taken over a shortlist: the weekend is in state destination. */
  shortlistTaken?: boolean;
  /** Persons who still owe something, per state whose step the module serves (F2.5). */
  missing?: Partial<Record<WeekendState, string[]>>;
  /** Persons who confirmed the weekend, reported by the responses module; the destination module reads them (D1). */
  confirmed?: string[];
  /** Every participant has a response, reported by the responses module (F2.5). */
  everyoneResponded?: boolean;
};
export type ProgressProvider = (db: Database, weekendId: string) => ModuleProgress;

/** The date of a weekend was fixed from a proposal; carries the poll answers per person (F5.3). */
export type DatesFixed = {
  weekendId: string;
  startsOn: string;
  endsOn: string;
  answers: { personId: string; answer: PollAnswer }[];
};
/** Runs in the transaction of fixing, so the reaction of a module happens with it or not at all. */
export type DatesFixedHook = (ctx: Context, event: DatesFixed) => void;

/** The fixed date of a weekend was cancelled and the poll runs again (F3.5). */
export type DatesUnfixed = { weekendId: string; startsOn: string; endsOn: string };
export type DatesUnfixedHook = (ctx: Context, event: DatesUnfixed) => void;

/** A participation or a confirmation of a weekend changed; runs in the transaction of the change. */
export type ParticipantsChangedHook = (ctx: Context, weekendId: string) => void;

/** Runs in the transaction of closing a weekend and throws to refuse it, such as F7.21. */
export type BeforeCloseHook = (ctx: Context, weekendId: string) => void;

/** Everything routes and jobs share, set up once with the app: database, settings and modules. */
export type Env = {
  db: Database;
  /** Address in invitation links and shared texts (BASE_URL). */
  baseUrl: string;
  progress: readonly ProgressProvider[];
  /** Modules that react to a fixed date; the dates module calls them (N1). */
  datesFixed?: readonly DatesFixedHook[];
  /** Modules that undo their reaction when the fixed date is cancelled (F3.5). */
  datesUnfixed?: readonly DatesUnfixedHook[];
  /** Modules that follow participations and confirmations, such as the voters of a round (D1). */
  participantsChanged?: readonly ParticipantsChangedHook[];
  /** Modules that may refuse closing a weekend (F2.6), such as for a missing rate (F7.21). */
  beforeClose?: readonly BeforeCloseHook[];
  /** Time zone TZ of deadlines and calendar days. */
  timeZone: string;
  /** Files in the data folder under their checksum. */
  files: FileStore;
  /** External services or their fakes (docs/03-arch.md, External services). */
  external: External;
};

/** Everything a store function needs: the environment, the acting person and the clock. */
export type Context = Env & {
  actor: Actor;
  now: Date;
  /** Calendar day of `now` in the time zone TZ, YYYY-MM-DD. */
  today: string;
  /** The request came with a key of an AI (F11.6). */
  viaKey?: boolean;
  /** Language of the request for texts the server writes, such as the share text (F12.4). */
  lang?: Lang;
};

/** Context of an order from the queue of a device (docs/03-arch.md, Sync). */
export type MutationContext = Context & {
  /** Version of the weekend on the device when the change was made. */
  baseVersion: number;
  /** Version before this order; above `baseVersion`, others changed the weekend meanwhile (F10.5). */
  version: number;
};

/** Orders a module carries out, by kind; each runs in the transaction that notes its id (F10.3). */
export type MutationHandlers = {
  [T in MutationType]?: (
    ctx: MutationContext,
    weekendId: string,
    payload: MutationPayload<T>,
  ) => void;
};

/**
 * Runs after an order was carried out and committed, outside its transaction, such as fetching a
 * missing rate (F7.6); the answer to the device waits for it, a failure is only logged.
 */
export type AfterMutationHook = (
  ctx: Context,
  weekendId: string,
  type: MutationType,
) => Promise<void>;

/** Part of a module in the whole state of a weekend, only what the person may read. */
export type StateProvider<K extends keyof WeekendModules = keyof WeekendModules> = (
  ctx: Context,
  weekendId: string,
) => WeekendModules[K];
