import assert from 'node:assert/strict';
import { test } from 'node:test';
import { can, RIGHTS, SESSION_ONLY, type Action, type Actor, type WeekendRole } from './access.ts';

const admin: Actor = { personId: 'a', isAdmin: true };
const person: Actor = { personId: 'p', isAdmin: false };

type Case = [label: string, actor: Actor, role: WeekendRole | null];
const CASES: Case[] = [
  ['administrator without role', admin, null],
  ['organizer', person, 'organizer'],
  ['participant', person, 'participant'],
  ['person outside the weekend', person, null],
];

// Rights table of docs/02-spec.md, Users and access: who may do what in a weekend.
const EXPECTED: Record<
  Action,
  [admin: boolean, organizer: boolean, participant: boolean, outsider: boolean]
> = {
  'person.list': [true, true, true, true],
  'person.listAll': [true, true, false, false],
  'person.manage': [true, false, false, false],
  'person.grant': [true, false, false, false],
  'weekend.create': [true, false, false, false],
  'weekend.read': [true, true, true, false],
  'weekend.update': [true, true, false, false],
  'weekend.participants': [true, true, false, false],
  'weekend.organizers': [true, false, false, false],
  'weekend.close': [true, true, false, false],
  'dates.manage': [true, true, false, false],
  'dates.answer': [true, true, true, false],
  'response.answer': [true, true, true, false],
  'response.proxy': [true, true, false, false],
  'destination.manage': [true, true, false, false],
  'round.manage': [true, true, false, false],
  'round.vote': [true, true, true, false],
  'program.manage': [true, true, false, false],
  'program.attend': [true, true, true, false],
  'document.shared': [true, true, false, false],
  'document.own': [true, true, true, false],
  'document.others': [true, true, false, false],
  'expense.create': [true, true, true, false],
  'expense.others': [true, true, false, false],
  'rate.manage': [true, true, false, false],
  'category.manage': [true, false, false, false],
  'key.manage': [true, false, false, false],
  'backup.read': [true, false, false, false],
  'photo.add': [true, true, true, false],
  'photo.own': [true, true, true, false],
  'photo.others': [true, true, false, false],
};

test('every action of the rights table has an expectation', () => {
  assert.deepEqual(Object.keys(RIGHTS).sort(), Object.keys(EXPECTED).sort());
});

for (const [action, expected] of Object.entries(EXPECTED) as [Action, boolean[]][]) {
  test(`rights: ${action}`, () => {
    CASES.forEach(([label, actor, role], i) => {
      assert.equal(can(actor, action, role, false), expected[i], `${label} on ${action}`);
    });
  });
}

test('the administrator keeps all rights in a weekend where he only participates', () => {
  for (const action of Object.keys(RIGHTS) as Action[]) {
    assert.equal(can(admin, action, 'participant', false), true, action);
  }
});

test('F11.3, F11.4 a key never performs an action that hands out access, whatever its person may do', () => {
  assert.deepEqual(SESSION_ONLY, ['person.grant']);
  for (const action of SESSION_ONLY) {
    assert.equal(can(admin, action, null, false), true, `${action} with a session`);
    for (const [label, actor, role] of CASES) {
      assert.equal(can(actor, action, role, true), false, `${label} on ${action} with a key`);
    }
  }
});

test('F11.3 a key has exactly the rights of its person on every other action', () => {
  for (const action of Object.keys(RIGHTS) as Action[]) {
    if (SESSION_ONLY.includes(action)) continue;
    for (const [label, actor, role] of CASES) {
      assert.equal(
        can(actor, action, role, true),
        can(actor, action, role, false),
        `${label} on ${action}`,
      );
    }
  }
});
