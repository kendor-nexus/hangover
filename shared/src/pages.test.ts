import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodedPath, isAppPage } from './pages.ts';

test('only the listed pages are pages of the app, also when encoded', () => {
  for (const path of ['/', '/e', '/planning', '/devices']) assert.ok(isAppPage(path), path);
  for (const path of ['/api/me', '/mcp', '/elsewhere', '/planning/x', '/planning/', '/x.jpg'])
    assert.ok(!isAppPage(path), path);
  assert.ok(isAppPage(decodedPath('/%70lanning')));
  assert.equal(decodedPath('/%E0'), '/%E0', 'an invalid encoding stays as it is');
});
