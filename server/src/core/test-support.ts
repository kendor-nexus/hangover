import assert from 'node:assert/strict';
import type { Actor } from '@hangover/shared';
import type { Database } from '../db/database.ts';
import { fakeExternal } from '../external/index.ts';
import { bootstrapAdmin, signInWithInvite } from './auth.ts';
import type { Context } from './context.ts';
import { AppError } from './errors.ts';
import { fileStore } from './files.ts';
import { createPerson } from './persons.ts';
import { createWeekend } from './weekends.ts';

/** Fixed clock of the store tests: 1 March 2027, a Monday. */
export const NOW = new Date('2027-03-01T10:00:00.000Z');
const TODAY = '2027-03-01';
export const BASE_URL = 'https://hangover.test';

export function contextFor(db: Database, actor: Actor, over: Partial<Context> = {}): Context {
  return {
    db,
    actor,
    now: NOW,
    today: TODAY,
    baseUrl: BASE_URL,
    progress: [],
    timeZone: 'Europe/Zurich',
    files: fileStore(null),
    external: fakeExternal(),
    ...over,
  };
}

export const days = (n: number, from: Date = NOW) => new Date(from.getTime() + n * 86_400_000);

/** Fails unless `fn` throws an AppError with the given HTTP status. */
export function rejects(fn: () => unknown, status: number, label: string) {
  assert.throws(
    fn,
    (error: unknown) => error instanceof AppError && error.statusCode === status,
    label,
  );
}

/** Secret of an invitation link: the fragment of its address. */
export const tokenOf = (url: string) => url.slice(url.indexOf('#') + 1);

export type People = Record<'admin' | 'organizer' | 'participant' | 'outsider', Actor>;

/** Administrator from the first start and three more persons, created through the store. */
export function seedPeople(db: Database): People {
  const token = bootstrapAdmin(db, NOW);
  if (!token) throw new Error('expected an empty database');
  const signIn = signInWithInvite(db, token, NOW);
  if (!signIn) throw new Error('administrator could not sign in');
  const admin: Actor = { personId: signIn.person.id, isAdmin: true };
  const add = (name: string): Actor => ({
    personId: createPerson(contextFor(db, admin), { name, isAdmin: false }).person.id,
    isAdmin: false,
  });
  return {
    admin,
    organizer: add('Renzo'),
    participant: add('Pöl'),
    outsider: add('Sandor'),
  };
}

export type WeekendSeed = {
  /** False leaves the weekend without date. */
  dated?: boolean;
  /** Start and end of a dated weekend; 23 to 26 September 2027 unless given. */
  dates?: { startsOn: string; endsOn: string };
  destination?: string;
  /** Further participants besides Renzo and Pöl. */
  also?: Actor[];
};

/** "Weekend 2027" created in `ctx`: Renzo organizes, Pöl takes part; returns its id. */
export function seedWeekend(ctx: Context, people: People, o: WeekendSeed = {}): string {
  const { startsOn, endsOn } = o.dates ?? { startsOn: '2027-09-23', endsOn: '2027-09-26' };
  const dated = o.dated ?? true;
  return createWeekend(ctx, {
    title: 'Weekend 2027',
    startsOn: dated ? startsOn : null,
    endsOn: dated ? endsOn : null,
    destination: o.destination ?? null,
    participants: [
      { personId: people.organizer.personId, role: 'organizer' },
      { personId: people.participant.personId, role: 'participant' },
      ...(o.also ?? []).map((a) => ({ personId: a.personId, role: 'participant' as const })),
    ],
  }).id;
}
