import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from './config.ts';

test('BASE_URL: without a value the local server address, a path is rejected', () => {
  assert.equal(readConfig({}).baseUrl, 'http://localhost:3000');
  assert.equal(readConfig({ PORT: '8080' }).baseUrl, 'http://localhost:8080');
  assert.equal(
    readConfig({ BASE_URL: 'https://hangover.example.org/' }).baseUrl,
    'https://hangover.example.org',
  );
  assert.throws(
    () => readConfig({ BASE_URL: 'https://hangover.example.org/app' }),
    /BASE_URL must be/,
  );
});

test('TZ: an unknown time zone stops the start, IANA zones pass', () => {
  assert.equal(readConfig({}).timeZone, 'Europe/Zurich');
  for (const zone of [
    'Europe/Zurich',
    'Europe/Belgrade',
    'America/Argentina/Buenos_Aires',
    'UTC',
  ]) {
    assert.equal(readConfig({ TZ: zone }).timeZone, zone);
  }
  for (const zone of ['Europe/Zuerich', 'Zurich', '+01:00', ':Europe/Zurich', 'Europe/../etc']) {
    assert.throws(() => readConfig({ TZ: zone }), /TZ must be an IANA time zone/, zone);
  }
});
