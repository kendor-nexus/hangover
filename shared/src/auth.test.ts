import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatLoginCode, LOGIN_CODE_ALPHABET, normalizeLoginCode } from './auth.ts';

test('F1.5: login code is read without hyphen, case and look-alike letters', () => {
  assert.equal(normalizeLoginCode('AB12-CD34'), 'AB12CD34');
  assert.equal(normalizeLoginCode(' ab12 cd34 '), 'AB12CD34');
  assert.equal(normalizeLoginCode('Ol12-CDi4'), '0112CD14');
  assert.equal(formatLoginCode('AB12CD34'), 'AB12-CD34');
});

test('F1.5: wrong length or letters outside the alphabet are no code', () => {
  assert.equal(normalizeLoginCode('AB12-CD3'), null);
  assert.equal(normalizeLoginCode('AB12-CD345'), null);
  assert.equal(normalizeLoginCode('AB12-CDU4'), null);
  assert.equal(normalizeLoginCode(''), null);
  assert.equal(LOGIN_CODE_ALPHABET.length, 32);
});
