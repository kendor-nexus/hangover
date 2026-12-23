import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testDatabase } from '../db/test-db.ts';
import { listHistory, recordHistory } from './history.ts';
import { createWeekend } from './weekends.ts';
import { contextFor, NOW, seedPeople } from './test-support.ts';

test('history: modules record changes with old and new value, read newest first', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const admin = contextFor(db, people.admin);
  const weekend = createWeekend(admin, {
    title: 'W',
    startsOn: null,
    endsOn: null,
    destination: null,
  });
  recordHistory(admin, {
    weekendId: weekend.id,
    action: 'created',
    subjectType: 'expense',
    subjectId: 'e1',
    subjectLabel: 'Nachtessen am Ufer',
  });
  recordHistory(
    contextFor(db, people.organizer, { now: new Date(NOW.getTime() + 60_000), viaKey: true }),
    {
      weekendId: weekend.id,
      action: 'updated',
      subjectType: 'expense',
      subjectId: 'e1',
      subjectLabel: 'Nachtessen am Ufer',
      changes: [{ field: 'Betrag', old: '168.50 EUR', new: '186.50 EUR' }],
    },
  );
  const entries = listHistory(contextFor(db, people.admin), weekend.id);
  assert.deepEqual(
    entries.map((e) => [e.personName, e.action, e.changes, e.viaKey]),
    [
      ['Renzo', 'updated', [{ field: 'Betrag', old: '168.50 EUR', new: '186.50 EUR' }], true],
      ['Administrator', 'created', [], false],
    ],
  );
});

test('D7: history entries can be neither changed nor deleted', (t) => {
  const db = testDatabase(t);
  const people = seedPeople(db);
  const admin = contextFor(db, people.admin);
  const weekend = createWeekend(admin, {
    title: 'W',
    startsOn: null,
    endsOn: null,
    destination: null,
  });
  recordHistory(admin, {
    weekendId: weekend.id,
    action: 'deleted',
    subjectType: 'payment',
    subjectId: 'p1',
    subjectLabel: 'Zahlung von Pöl an Renzo',
  });
  assert.throws(() => db.exec("UPDATE history_entry SET subject_label = 'x'"), /cannot be changed/);
  assert.throws(() => db.exec('DELETE FROM history_entry'), /cannot be deleted/);
  assert.equal(listHistory(admin, weekend.id).length, 1);
});
