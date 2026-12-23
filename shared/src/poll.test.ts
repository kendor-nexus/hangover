import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countResponses, responseFromPoll } from './poll.ts';

test('F5.3 poll answer becomes response: yes, if needed becomes maybe, no stays no', () => {
  assert.equal(responseFromPoll('yes'), 'yes');
  assert.equal(responseFromPoll('ifneeded'), 'maybe');
  assert.equal(responseFromPoll('no'), 'no');
});

test('F5.2 counts per answer, persons without answer are open', () => {
  const counts = countResponses([
    { answer: 'yes' },
    { answer: 'yes' },
    { answer: 'maybe' },
    { answer: 'no' },
    { answer: null },
  ]);
  assert.deepEqual(counts, { yes: 2, maybe: 1, no: 1, open: 1 });
  assert.deepEqual(countResponses([]), { yes: 0, maybe: 0, no: 0, open: 0 });
});
