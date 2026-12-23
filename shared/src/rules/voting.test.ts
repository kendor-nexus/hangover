import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
  countYes,
  finalOutcome,
  finalStanding,
  preliminaryOutcome,
  tiebreakOutcome,
  secureRandomInt,
  tallyFinal,
  runoffOutcome,
  vetoedOut,
  type RandomInt,
  type YesCount,
  type YesNoBallot,
} from './voting.ts';

/** Random source that returns the given values in turn, so that a lot is reproducible. */
function sequence(...values: number[]): RandomInt {
  let next = 0;
  return (max) => {
    const value = values[next++];
    assert.ok(value !== undefined && value < max, `unexpected draw from ${max}`);
    return value;
  };
}

const noLot: RandomInt = () => assert.fail('no lot expected');

/** Yes votes for the destinations d1, d2, … in this order. */
function counts(...yes: number[]): YesCount[] {
  return yes.map((n, i) => ({ id: `d${i + 1}`, yes: n }));
}

const shortlist = JSON.parse(
  readFileSync(new URL('../../fixtures/shortlist-2027.json', import.meta.url), 'utf8'),
) as { destinations: { city: string }[] };
const cities = shortlist.destinations.map((destination) => destination.city);

function city(index: number): string {
  const name = cities[index];
  assert.ok(name !== undefined);
  return name;
}

/**
 * Ballots of eight persons over the whole shortlist with the given yes votes per shortlist index;
 * even persons answer no to the rest, odd persons leave it out (abstention, F4.20).
 */
function shortlistBallots(yes: Record<number, number>): YesNoBallot[] {
  return Array.from({ length: 8 }, (_, person) => {
    const ballot: Record<string, boolean> = {};
    cities.forEach((name, index) => {
      if (person < (yes[index] ?? 0)) ballot[name] = true;
      else if (person % 2 === 0) ballot[name] = false;
    });
    return ballot;
  });
}

describe('B1 finalists', () => {
  test('spec example: yes votes 7, 6, 6, 5, 4, 4, 2 give six finalists', () => {
    assert.deepEqual(preliminaryOutcome(counts(7, 6, 6, 5, 4, 4, 2)), {
      kind: 'final',
      finalists: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'],
    });
  });

  test('B1: spec example: yes votes 7, 6, 6, 5, 4, 4, 4, 4, 2 give eight finalists', () => {
    assert.deepEqual(preliminaryOutcome(counts(7, 6, 6, 5, 4, 4, 4, 4, 2)), {
      kind: 'final',
      finalists: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8'],
    });
    assert.deepEqual(preliminaryOutcome(counts(1, 1, 1, 1, 1, 1, 1, 1, 0)), {
      kind: 'final',
      finalists: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8'],
    });
  });

  test('B1: at most five without a tie on fifth place', () => {
    assert.deepEqual(preliminaryOutcome(counts(9, 8, 7, 6, 5, 4, 3)), {
      kind: 'final',
      finalists: ['d1', 'd2', 'd3', 'd4', 'd5'],
    });
  });

  test('B1: a destination without yes never reaches the final', () => {
    assert.deepEqual(preliminaryOutcome(counts(3, 0, 2, 0)), {
      kind: 'final',
      finalists: ['d1', 'd3'],
    });
    assert.deepEqual(preliminaryOutcome(counts(1, 1, 1, 1, 1, 0, 0)), {
      kind: 'final',
      finalists: ['d1', 'd2', 'd3', 'd4', 'd5'],
    });
  });

  test('one, none or no destinations at all (F4.21 decides what follows)', () => {
    assert.deepEqual(preliminaryOutcome(counts(0, 2, 0)), { kind: 'final', finalists: ['d2'] });
    assert.deepEqual(preliminaryOutcome(counts(0, 0)), { kind: 'final', finalists: [] });
    assert.deepEqual(preliminaryOutcome([]), { kind: 'final', finalists: [] });
  });

  test('B1: order: most yes first, ties in the given order', () => {
    assert.deepEqual(preliminaryOutcome(counts(2, 5, 2, 7)), {
      kind: 'final',
      finalists: ['d4', 'd2', 'd1', 'd3'],
    });
  });

  test('B1, B5: more than eight on the tie of fifth place start the tiebreak', () => {
    assert.deepEqual(preliminaryOutcome(counts(7, 6, 6, 5, 4, 4, 4, 4, 4, 2)), {
      kind: 'tiebreak',
      seeded: ['d1', 'd2', 'd3', 'd4'],
      tied: ['d5', 'd6', 'd7', 'd8', 'd9'],
      picks: 1,
    });
    assert.deepEqual(preliminaryOutcome(counts(1, 1, 1, 1, 1, 1, 1, 1, 1, 0)), {
      kind: 'tiebreak',
      seeded: [],
      tied: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'd9'],
      picks: 5,
    });
  });

  test('rejects counts that are not whole numbers from zero or repeat a destination', () => {
    assert.throws(() => preliminaryOutcome([{ id: 'd1', yes: -1 }]), RangeError);
    assert.throws(() => preliminaryOutcome([{ id: 'd1', yes: 1.5 }]), RangeError);
    assert.throws(() => preliminaryOutcome([...counts(1), ...counts(2)]), RangeError);
  });

  test('B1: countYes counts yes per destination; no and missing count nothing', () => {
    const ballots: YesNoBallot[] = [{ d1: true, d2: false }, { d1: true, d3: true }, {}];
    assert.deepEqual(countYes(['d1', 'd2', 'd3'], ballots), counts(2, 0, 1));
    assert.deepEqual(countYes(['d1'], []), counts(0));
    assert.throws(() => countYes(['d1'], [{ d9: true }]), RangeError);
  });

  test('B1: shortlist of 35 destinations and eight persons: six finalists', () => {
    assert.equal(cities.length, 35);
    const yes: Record<number, number> = { 10: 8, 3: 6, 20: 6, 34: 5, 0: 4, 17: 4, 5: 2, 6: 1 };
    const tally = countYes(cities, shortlistBallots(yes));
    assert.equal(tally.length, 35);
    assert.deepEqual(
      tally.filter((entry) => entry.yes > 0),
      [0, 3, 5, 6, 10, 17, 20, 34].map((index) => ({ id: city(index), yes: yes[index] })),
    );
    assert.deepEqual(preliminaryOutcome(tally), {
      kind: 'final',
      finalists: [10, 3, 20, 34, 0, 17].map(city),
    });
  });
});

describe('B2 points', () => {
  /** Points per place of one ballot that ranks all finalists in their order. */
  function placePoints(count: number): number[] {
    const finalists = Array.from({ length: count }, (_, i) => `f${i + 1}`);
    return tallyFinal(finalists, [{ ranking: finalists }]).map((tally) => tally.points);
  }

  test('B2: with n finalists place 1 gives n-1 points, each further place one less, the last 0', () => {
    assert.deepEqual(placePoints(5), [4, 3, 2, 1, 0]);
    assert.deepEqual(placePoints(6), [5, 4, 3, 2, 1, 0]);
    assert.deepEqual(placePoints(8), [7, 6, 5, 4, 3, 2, 1, 0]);
    assert.deepEqual(placePoints(1), [0]);
  });

  test('B2: points add up over all persons, in the order of the finalists', () => {
    const ballots = [
      { ranking: ['a', 'b', 'c'] },
      { ranking: ['b', 'a', 'c'], veto: 'c' },
      { ranking: ['b', 'c', 'a'] },
    ];
    assert.deepEqual(tallyFinal(['a', 'b', 'c'], ballots), [
      { id: 'a', points: 3, vetoes: 0 },
      { id: 'b', points: 5, vetoes: 0 },
      { id: 'c', points: 1, vetoes: 1 },
    ]);
  });

  test('a missing ballot or place gives no points (F4.20)', () => {
    assert.deepEqual(tallyFinal(['a', 'b', 'c'], [{ ranking: ['c'] }]), [
      { id: 'a', points: 0, vetoes: 0 },
      { id: 'b', points: 0, vetoes: 0 },
      { id: 'c', points: 2, vetoes: 0 },
    ]);
    assert.deepEqual(tallyFinal(['a'], []), [{ id: 'a', points: 0, vetoes: 0 }]);
  });

  test('rejects a repeated or unknown destination and an unknown veto', () => {
    assert.throws(() => tallyFinal(['a', 'b'], [{ ranking: ['a', 'a'] }]), RangeError);
    assert.throws(() => tallyFinal(['a', 'b'], [{ ranking: ['a', 'x'] }]), RangeError);
    assert.throws(() => tallyFinal(['a', 'b'], [{ ranking: ['a', 'b'], veto: 'x' }]), RangeError);
  });
});

describe('B3 veto', () => {
  test('two or more vetoes drop a destination out, one does not', () => {
    const tallies = [
      { id: 'x', vetoes: 2 },
      { id: 'y', vetoes: 1 },
      { id: 'z', vetoes: 3 },
      { id: 'w', vetoes: 0 },
    ];
    assert.deepEqual(vetoedOut(tallies), ['x', 'z']);
  });

  test('B3: if all would drop out, the vetoes do not count', () => {
    assert.deepEqual(
      vetoedOut([
        { id: 'x', vetoes: 2 },
        { id: 'y', vetoes: 2 },
      ]),
      [],
    );
    assert.deepEqual(vetoedOut([]), []);
  });
});

describe('B4 winner', () => {
  test('spec example: X 27 points and 2 vetoes, Y 24 points and 1 veto: Y wins', () => {
    assert.deepEqual(
      finalOutcome([
        { id: 'X', points: 27, vetoes: 2 },
        { id: 'Y', points: 24, vetoes: 1 },
      ]),
      { kind: 'winner', winner: 'Y', eliminated: ['X'] },
    );
  });

  test('B3: if all drop out by veto, the most points win', () => {
    assert.deepEqual(
      finalOutcome([
        { id: 'X', points: 27, vetoes: 2 },
        { id: 'Y', points: 24, vetoes: 2 },
      ]),
      { kind: 'winner', winner: 'X', eliminated: [] },
    );
  });

  test('B4: spec example: X and Y 24 points, X no veto and Y one: X wins without a runoff', () => {
    assert.deepEqual(
      finalOutcome([
        { id: 'Y', points: 24, vetoes: 1 },
        { id: 'X', points: 24, vetoes: 0 },
      ]),
      { kind: 'winner', winner: 'X', eliminated: [] },
    );
  });

  test('B4: on equal points fewer vetoes win, equal vetoes start the runoff (B6)', () => {
    assert.deepEqual(
      finalOutcome([
        { id: 'a', points: 20, vetoes: 1 },
        { id: 'b', points: 22, vetoes: 2 },
        { id: 'c', points: 20, vetoes: 1 },
        { id: 'd', points: 19, vetoes: 0 },
        { id: 'e', points: 20, vetoes: 0 },
      ]),
      { kind: 'winner', winner: 'e', eliminated: ['b'] },
    );
    assert.deepEqual(
      finalOutcome([
        { id: 'a', points: 20, vetoes: 1 },
        { id: 'b', points: 22, vetoes: 2 },
        { id: 'c', points: 20, vetoes: 1 },
        { id: 'd', points: 19, vetoes: 0 },
      ]),
      { kind: 'tie', tied: ['a', 'c'], eliminated: ['b'] },
    );
  });

  test('B3, B4: if the vetoes do not count, equal points start the runoff whatever the vetoes', () => {
    assert.deepEqual(
      finalOutcome([
        { id: 'X', points: 24, vetoes: 3 },
        { id: 'Y', points: 24, vetoes: 2 },
        { id: 'Z', points: 20, vetoes: 2 },
      ]),
      { kind: 'tie', tied: ['X', 'Y'], eliminated: [] },
    );
  });

  test('B4: from ballots to the winner', () => {
    const finalists = ['a', 'b', 'c'];
    const ballots = [
      { ranking: ['a', 'b', 'c'], veto: 'c' },
      { ranking: ['a', 'c', 'b'] },
      { ranking: ['c', 'a', 'b'], veto: 'b' },
      { ranking: ['b', 'a', 'c'], veto: 'b' },
    ];
    assert.deepEqual(finalOutcome(tallyFinal(finalists, ballots)), {
      kind: 'winner',
      winner: 'a',
      eliminated: ['b'],
    });
  });

  test('rejects a final without destinations', () => {
    assert.throws(() => finalOutcome([]), RangeError);
  });
});

describe('B4 standing of the final (F4.19)', () => {
  test('B4: groups by points, then fewer vetoes; vetoed out ones apart (B3)', () => {
    assert.deepEqual(
      finalStanding([
        { id: 'a', points: 20, vetoes: 1 },
        { id: 'b', points: 22, vetoes: 2 },
        { id: 'c', points: 20, vetoes: 0 },
        { id: 'd', points: 19, vetoes: 0 },
        { id: 'e', points: 20, vetoes: 1 },
        { id: 'f', points: 25, vetoes: 3 },
        { id: 'g', points: 19, vetoes: 0 },
      ]),
      { groups: [['c'], ['a', 'e'], ['d', 'g']], eliminated: ['b', 'f'], vetoesCount: true },
    );
  });

  test('B3, B4: if all would drop out, the vetoes neither eliminate nor order equal points', () => {
    assert.deepEqual(
      finalStanding([
        { id: 'X', points: 20, vetoes: 2 },
        { id: 'Y', points: 24, vetoes: 3 },
        { id: 'Z', points: 24, vetoes: 2 },
      ]),
      { groups: [['Y', 'Z'], ['X']], eliminated: [], vetoesCount: false },
    );
  });

  test('B4: one finalist forms one group; a repeated destination is rejected', () => {
    assert.deepEqual(finalStanding([{ id: 'a', points: 0, vetoes: 1 }]), {
      groups: [['a']],
      eliminated: [],
      vetoesCount: true,
    });
    assert.throws(
      () =>
        finalStanding([
          { id: 'a', points: 1, vetoes: 0 },
          { id: 'a', points: 2, vetoes: 0 },
        ]),
      RangeError,
    );
  });
});

describe('B5 tiebreak of the preliminary round', () => {
  const tiebreak = {
    seeded: ['d1', 'd2', 'd3'],
    tied: ['d4', 'd5', 'd6', 'd7', 'd8', 'd9'],
    picks: 2,
  };

  test('B5: spec example 6, 6, 5, 3, 3, 3, 3, 3, 3: three seeded, each person picks two of six', () => {
    assert.deepEqual(preliminaryOutcome(counts(6, 6, 5, 3, 3, 3, 3, 3, 3)), {
      kind: 'tiebreak',
      ...tiebreak,
    });
    const ballots = [
      ['d5', 'd4'],
      ['d5', 'd4'],
      ['d5', 'd6'],
      ['d4', 'd5'],
      ['d5', 'd7'],
      ['d4', 'd6'],
      ['d5', 'd8'],
      ['d4', 'd9'],
    ];
    assert.deepEqual(tiebreakOutcome(tiebreak, ballots, noLot), {
      finalists: ['d1', 'd2', 'd3', 'd5', 'd4'],
      votes: [
        { id: 'd4', votes: 5 },
        { id: 'd5', votes: 6 },
        { id: 'd6', votes: 2 },
        { id: 'd7', votes: 1 },
        { id: 'd8', votes: 1 },
        { id: 'd9', votes: 1 },
      ],
      lot: null,
    });
  });

  test('B5: a renewed tie takes all tied along without a lot while there are at most eight', () => {
    const oneClear = [
      ['d4', 'd5'],
      ['d4', 'd6'],
      ['d4', 'd7'],
      ['d5', 'd6'],
      ['d7', 'd8'],
    ];
    assert.deepEqual(tiebreakOutcome(tiebreak, oneClear, noLot), {
      finalists: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'],
      votes: [
        { id: 'd4', votes: 3 },
        { id: 'd5', votes: 2 },
        { id: 'd6', votes: 2 },
        { id: 'd7', votes: 2 },
        { id: 'd8', votes: 1 },
        { id: 'd9', votes: 0 },
      ],
      lot: null,
    });
    const fiveTied = [
      ['d4', 'd5'],
      ['d6', 'd7'],
      ['d8', 'd4'],
      ['d5', 'd6'],
      ['d7', 'd8'],
    ];
    assert.deepEqual(tiebreakOutcome(tiebreak, fiveTied, noLot).finalists, [
      'd1',
      'd2',
      'd3',
      'd4',
      'd5',
      'd6',
      'd7',
      'd8',
    ]);
  });

  test('B5: over eight the lot draws up to five, which the result records', () => {
    const ballots = [
      ['d4', 'd5'],
      ['d6', 'd7'],
      ['d8', 'd9'],
    ];
    assert.deepEqual(tiebreakOutcome(tiebreak, ballots, sequence(2, 0)), {
      finalists: ['d1', 'd2', 'd3', 'd4', 'd6'],
      votes: [
        { id: 'd4', votes: 1 },
        { id: 'd5', votes: 1 },
        { id: 'd6', votes: 1 },
        { id: 'd7', votes: 1 },
        { id: 'd8', votes: 1 },
        { id: 'd9', votes: 1 },
      ],
      lot: { among: ['d4', 'd5', 'd6', 'd7', 'd8', 'd9'], drawn: ['d4', 'd6'] },
    });
  });

  test('B5: the lot draws only the places left after the clear ones', () => {
    const ballots = [
      ['d4', 'd5'],
      ['d4', 'd6'],
      ['d4', 'd7'],
      ['d8', 'd9'],
      ['d5', 'd6'],
      ['d7', 'd8'],
      ['d9'],
    ];
    assert.deepEqual(tiebreakOutcome(tiebreak, ballots, sequence(1)), {
      finalists: ['d1', 'd2', 'd3', 'd4', 'd6'],
      votes: [
        { id: 'd4', votes: 3 },
        { id: 'd5', votes: 2 },
        { id: 'd6', votes: 2 },
        { id: 'd7', votes: 2 },
        { id: 'd8', votes: 2 },
        { id: 'd9', votes: 2 },
      ],
      lot: { among: ['d5', 'd6', 'd7', 'd8', 'd9'], drawn: ['d6'] },
    });
  });

  test('B5: the limit of finalists decides when the lot draws', () => {
    const ballots = [
      ['d4', 'd5'],
      ['d4', 'd6'],
      ['d4', 'd7'],
      ['d5', 'd6'],
      ['d7', 'd8'],
    ];
    assert.deepEqual(tiebreakOutcome(tiebreak, ballots, sequence(2), 6), {
      finalists: ['d1', 'd2', 'd3', 'd4', 'd7'],
      votes: [
        { id: 'd4', votes: 3 },
        { id: 'd5', votes: 2 },
        { id: 'd6', votes: 2 },
        { id: 'd7', votes: 2 },
        { id: 'd8', votes: 1 },
        { id: 'd9', votes: 0 },
      ],
      lot: { among: ['d5', 'd6', 'd7'], drawn: ['d7'] },
    });
  });

  test('without any ballot the lot decides among all tied (F4.20)', () => {
    const result = tiebreakOutcome(tiebreak, [], sequence(3, 0));
    assert.deepEqual(result.lot, {
      among: ['d4', 'd5', 'd6', 'd7', 'd8', 'd9'],
      drawn: ['d4', 'd7'],
    });
    assert.deepEqual(result.finalists, ['d1', 'd2', 'd3', 'd4', 'd7']);
  });

  test('B5: with the default random source the lot draws distinct tied destinations', () => {
    const result = tiebreakOutcome(tiebreak, []);
    assert.equal(result.finalists.length, 5);
    assert.equal(new Set(result.finalists).size, 5);
    assert.ok(result.lot?.drawn.every((id) => tiebreak.tied.includes(id)));
  });

  test('rejects ballots with too many, repeated or not tied destinations', () => {
    assert.throws(() => tiebreakOutcome(tiebreak, [['d4', 'd5', 'd6']], noLot), RangeError);
    assert.throws(() => tiebreakOutcome(tiebreak, [['d4', 'd4']], noLot), RangeError);
    assert.throws(() => tiebreakOutcome(tiebreak, [['d1', 'd4']], noLot), RangeError);
  });

  test('rejects a random source outside its range', () => {
    assert.throws(() => tiebreakOutcome(tiebreak, [], () => 6), RangeError);
    assert.throws(() => tiebreakOutcome(tiebreak, [], () => 0.5), RangeError);
  });

  test('B5: shortlist of 35 destinations: tiebreak, then five finalists', () => {
    const yes = { 10: 8, 3: 6, 20: 5, 34: 4, 0: 4, 17: 4, 5: 4, 6: 4, 1: 4, 7: 1 };
    const outcome = preliminaryOutcome(countYes(cities, shortlistBallots(yes)));
    assert.deepEqual(outcome, {
      kind: 'tiebreak',
      seeded: [10, 3, 20].map(city),
      tied: [0, 1, 5, 6, 17, 34].map(city),
      picks: 2,
    });
    if (outcome.kind !== 'tiebreak') assert.fail('tiebreak expected');
    const [c0, c1, c5, c6, c17, c34] = [0, 1, 5, 6, 17, 34].map(city) as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const ballots = [
      [c34, c5],
      [c34, c5],
      [c5, c34],
      [c34, c5],
      [c5, c34],
      [c34, c0],
      [c0, c17],
      [c1, c6],
    ];
    assert.deepEqual(
      tiebreakOutcome(outcome, ballots, noLot).finalists,
      [10, 3, 20, 34, 5].map(city),
    );
  });
});

describe('B6 runoff of the final', () => {
  test('the destination with the most votes wins', () => {
    assert.deepEqual(runoffOutcome(['a', 'b', 'c'], ['a', 'b', 'b', 'c'], noLot), {
      winner: 'b',
      votes: [
        { id: 'a', votes: 1 },
        { id: 'b', votes: 2 },
        { id: 'c', votes: 1 },
      ],
      lot: null,
    });
  });

  test('B6: 2:2:1, a renewed tie is decided by lot only among the two with the most votes', () => {
    assert.deepEqual(runoffOutcome(['a', 'b', 'c'], ['a', 'a', 'b', 'b', 'c'], sequence(1)), {
      winner: 'b',
      votes: [
        { id: 'a', votes: 2 },
        { id: 'b', votes: 2 },
        { id: 'c', votes: 1 },
      ],
      lot: { among: ['a', 'b'], drawn: ['b'] },
    });
  });

  test('B6: with the default random source the lot never draws the one with fewer votes', () => {
    for (let i = 0; i < 50; i++) {
      const result = runoffOutcome(['a', 'b', 'c'], ['a', 'b', 'c', 'b', 'a']);
      assert.notEqual(result.winner, 'c');
      assert.deepEqual(result.lot?.among, ['a', 'b']);
    }
  });

  test('B6: without any ballot the lot decides among all tied', () => {
    const result = runoffOutcome(['a', 'b'], [], sequence(0));
    assert.equal(result.winner, 'a');
    assert.deepEqual(result.lot, { among: ['a', 'b'], drawn: ['a'] });
  });

  test('rejects a ballot for a destination that is not tied', () => {
    assert.throws(() => runoffOutcome(['a', 'b'], ['c'], noLot), RangeError);
  });
});

describe('random source', () => {
  test('secureRandomInt draws whole numbers below the bound', () => {
    for (let max = 1; max <= 10; max++) {
      for (let i = 0; i < 50; i++) {
        const value = secureRandomInt(max);
        assert.ok(Number.isInteger(value) && value >= 0 && value < max);
      }
    }
    assert.throws(() => secureRandomInt(0), RangeError);
    assert.throws(() => secureRandomInt(2.5), RangeError);
  });
});
