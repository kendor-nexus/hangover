import type { FastifyPluginAsync } from 'fastify';
import type {
  AfterMutationHook,
  BeforeCloseHook,
  DatesFixedHook,
  DatesUnfixedHook,
  MutationHandlers,
  ParticipantsChangedHook,
  ProgressProvider,
  StateProvider,
} from '../core/context.ts';
import type { FileReferences } from '../core/files.ts';
import type { Job } from '../jobs/scheduler.ts';
import { expenseModule } from './expenses/index.ts';
import { photoModule } from './photos/index.ts';
import { programModule } from './program/index.ts';
import { dateModule } from './dates/index.ts';
import { destinationModule } from './destination/index.ts';
import { responseModule } from './responses/index.ts';

/** A module brings its own endpoints; its tables come as migrations under db/migrations (N1). */
export type ServerModule = {
  name: string;
  /** Routes under /api; they get the store context with `contextOf(request)` from core/http.ts. */
  routes: FastifyPluginAsync;
  /** Shortlist taken and missing persons of its step, for state and overview (F2.5). */
  progress?: ProgressProvider;
  /** Reacts when the date of a weekend is fixed from a proposal (F5.3). */
  onDatesFixed?: DatesFixedHook;
  /** Undoes that reaction when the fixed date is cancelled (F3.5). */
  onDatesUnfixed?: DatesUnfixedHook;
  /** Reacts when a participation or a confirmation of a weekend changes (D1). */
  onParticipantsChanged?: ParticipantsChangedHook;
  /** May refuse closing a weekend, such as while a rate is missing (F7.21). */
  beforeClose?: BeforeCloseHook;
  /** Job the core runs every minute, such as ending rounds after their deadline (F4.14). */
  everyMinute?: Job;
  /** Its part of the state on the device, under its name (docs/03-arch.md, Sync). */
  state?: StateProvider;
  /** Orders from the queues of the devices it carries out, by kind (F10.3). */
  mutations?: MutationHandlers;
  /** Checksums of all files it still needs; the rest under files/ is removed (N9). */
  fileReferences?: FileReferences;
  /** Runs after an order of the module was committed, such as fetching a missing rate (F7.6). */
  afterMutation?: AfterMutationHook;
};

/** All modules. A new module adds one entry here and changes no other module (N1). */
export const modules: ServerModule[] = [
  dateModule,
  responseModule,
  destinationModule,
  programModule,
  expenseModule,
  photoModule,
];
