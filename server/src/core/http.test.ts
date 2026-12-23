import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FastifyRequest } from 'fastify';
import { requestLang } from './http.ts';

const request = (acceptLanguage?: string) =>
  ({ headers: acceptLanguage ? { 'accept-language': acceptLanguage } : {} }) as FastifyRequest;

test('F12.4 the language of a request: parameter, else Accept-Language, else English', () => {
  assert.equal(requestLang(request('en-US'), 'de'), 'de');
  assert.equal(requestLang(request('de-CH,de;q=0.9,en;q=0.8')), 'de');
  assert.equal(requestLang(request('fr-CH')), 'en');
  assert.equal(requestLang(request()), 'en');
});
