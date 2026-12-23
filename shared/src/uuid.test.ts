import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uuidv7 } from './uuid.ts';

test('uuidv7 has version 7, the variant bits and the time in front', () => {
  const id = uuidv7(Date.UTC(2027, 8, 23, 12));
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(
    id.slice(0, 13).replace('-', ''),
    Date.UTC(2027, 8, 23, 12).toString(16).padStart(12, '0'),
  );
});

test('uuidv7 sorts by time and differs within the same millisecond', () => {
  assert.ok(uuidv7(1_000) < uuidv7(2_000));
  assert.notEqual(uuidv7(5_000), uuidv7(5_000));
});

test('uuidv7 counts up within the same millisecond, so the order of making is the order of keys', () => {
  const ids = Array.from({ length: 1_000 }, () => uuidv7(7_000));
  assert.deepEqual([...ids].sort(), ids);
  assert.equal(new Set(ids).size, ids.length);
});
