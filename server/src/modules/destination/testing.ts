import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { readShortlist, type Actor, type DestinationInput, type RandomInt } from '@hangover/shared';
import type { ProgressProvider } from '../../core/context.ts';
import { fileStore } from '../../core/files.ts';
import { createPerson } from '../../core/persons.ts';
import { contextFor, seedPeople, seedWeekend, type People } from '../../core/test-support.ts';
import { tempDir, testDatabase } from '../../db/test-db.ts';
import { transaction, type Database } from '../../db/database.ts';
import { followVoters } from './rounds.ts';
import type { DestinationContext } from './view.ts';
import { progress } from './view.ts';

/** The 35 destinations of the reference shortlist (shared/fixtures/shortlist-2027.json). */
export function referenceShortlist(): DestinationInput[] {
  const file = new URL('../../../../shared/fixtures/shortlist-2027.json', import.meta.url);
  const result = readShortlist(JSON.parse(readFileSync(file, 'utf8')));
  if (!result.ok) throw new Error('reference shortlist does not read');
  return result.destinations;
}

/** The first `n` destinations of the reference shortlist. */
export const firstDestinations = (n: number) => referenceShortlist().slice(0, n);

/** Lot that always draws the first of the pool. */
const firstOfPool: RandomInt = () => 0;

export type Setup = {
  db: Database;
  people: People & { third: Actor };
  weekendId: string;
  /** Files of this test in a throwaway folder. */
  filesDir: string;
  /** Store context of a person; confirmations come from the stand-in of the responses module. */
  as: (actor: Actor, over?: Partial<DestinationContext>) => DestinationContext;
  /** Like the responses module, a change of confirmations reaches the running round (D1). */
  confirm: (...actors: Actor[]) => void;
  withdraw: (...actors: Actor[]) => void;
};

/**
 * Weekend 23 to 26 September 2027 with Renzo organizing and Pöl and Rasko participating; Sandor
 * stays outside. Renzo, Pöl and Rasko have confirmed unless `confirmed` says otherwise (D1).
 */
export function setup(t: TestContext, { confirmed = true } = {}): Setup {
  const db = testDatabase(t);
  const base = seedPeople(db);
  const admin = contextFor(db, base.admin);
  const third: Actor = {
    personId: createPerson(admin, { name: 'Rasko', isAdmin: false }).person.id,
    isAdmin: false,
  };
  const people = { ...base, third };
  const weekendId = seedWeekend(admin, base, { also: [third] });
  const filesDir = tempDir(t, 'hangover-files-');
  const confirmedIds = new Set(
    confirmed ? [people.organizer, people.participant, third].map((a) => a.personId) : [],
  );
  // Stands in for the responses module, which reports the confirmations (D1).
  const responses: ProgressProvider = () => ({ confirmed: [...confirmedIds] });
  const as = (actor: Actor, over: Partial<DestinationContext> = {}): DestinationContext => ({
    ...contextFor(db, actor, {
      progress: [responses, progress],
      participantsChanged: [followVoters],
      files: fileStore(filesDir),
    }),
    random: firstOfPool,
    ...over,
  });
  const changed = () => transaction(db, () => followVoters(as(base.admin), weekendId));
  return {
    db,
    people,
    weekendId,
    filesDir,
    as,
    confirm: (...actors) => {
      actors.forEach((a) => confirmedIds.add(a.personId));
      changed();
    },
    withdraw: (...actors) => {
      actors.forEach((a) => confirmedIds.delete(a.personId));
      changed();
    },
  };
}
