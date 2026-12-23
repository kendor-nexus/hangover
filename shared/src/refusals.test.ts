import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DESTINATION_REFUSALS, destinationRefusalOf } from './refusals.ts';

test('F4.1: every refusal of the shortlist maps back to its key by the message of the server', () => {
  for (const [key, message] of Object.entries(DESTINATION_REFUSALS)) {
    assert.equal(destinationRefusalOf(message), key, key);
  }
  assert.equal(destinationRefusalOf('Something else'), undefined);
  assert.equal(destinationRefusalOf(undefined), undefined);
  assert.equal(destinationRefusalOf(null), undefined);
});
