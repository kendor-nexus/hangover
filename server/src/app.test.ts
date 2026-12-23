import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { bootstrapAdmin } from './core/auth.ts';
import { SIGN_IN_FAILURES } from './core/security.ts';
import { tempDir } from './db/test-db.ts';
import { BASE_URL, tokenOf } from './core/test-support.ts';
import { signInAdmin as adminCookie, signInWith as signIn, testApp } from './test-app.ts';

const setup = (t: TestContext, webRoot?: string, baseUrl?: string) =>
  testApp(t, { version: '1.2.3', webRoot, baseUrl });
/** Folder with a built UI: index.html with an inline script, as Vite leaves it. */
function webRootWith(t: TestContext, html: string): string {
  const webRoot = tempDir(t, 'hangover-web-');
  writeFileSync(path.join(webRoot, 'index.html'), html);
  return webRoot;
}

test('GET /api/health reports status and version without sign-in', async (t) => {
  const { app } = await setup(t);
  const response = await app.inject('/api/health');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok', version: '1.2.3' });
});

test('serves the built UI for the pages of the app only, never for other paths', async (t) => {
  const webRoot = mkdtempSync(path.join(tmpdir(), 'hangover-web-'));
  t.after(() => rmSync(webRoot, { recursive: true, force: true }));
  writeFileSync(
    path.join(webRoot, 'index.html'),
    '<!doctype html><html data-app="hangover"></html>',
  );
  const { app } = await setup(t, webRoot);
  for (const url of ['/', '/weekends', '/e']) {
    const page = await app.inject(url);
    assert.equal(page.statusCode, 200, url);
    assert.match(page.body, /data-app="hangover"/, url);
  }
  for (const url of ['/elsewhere', '/elsewhere?x=1', '/planning/x', '/%70lanning-not']) {
    assert.equal((await app.inject(url)).statusCode, 404, url);
  }
  assert.equal((await app.inject('/%70lanning')).statusCode, 200, 'decoded page');
  assert.equal((await app.inject('/assets/missing.js')).statusCode, 404);
  assert.deepEqual((await app.inject('/api/unknown')).json(), { error: 'not_found' });
});

test('N3: every response tells search engines not to index', async (t) => {
  const webRoot = mkdtempSync(path.join(tmpdir(), 'hangover-web-'));
  t.after(() => rmSync(webRoot, { recursive: true, force: true }));
  writeFileSync(path.join(webRoot, 'index.html'), '<!doctype html>');
  const { app } = await setup(t, webRoot);
  for (const url of ['/', '/weekends', '/api/health', '/api/weekends', '/api/unknown']) {
    assert.equal((await app.inject(url)).headers['x-robots-tag'], 'noindex, nofollow', url);
  }
});

test('F1.3: without access every API path but sign-in and health answers with an error', async (t) => {
  const { app } = await setup(t);
  const requests = [
    ['GET', '/api/me'],
    ['GET', '/api/docs'],
    ['GET', '/api/persons'],
    ['POST', '/api/persons'],
    ['GET', '/api/weekends'],
    ['POST', '/api/weekends'],
    ['GET', '/api/weekends/proposal'],
    ['GET', '/api/weekends/some-id'],
    ['PATCH', '/api/weekends/some-id'],
    ['POST', '/api/weekends/some-id/close'],
    ['POST', '/api/auth/code'],
    ['POST', '/api/auth/logout'],
  ] as const;
  // The route decides, not the raw address: encoded forms need the sign-in as well.
  const encoded = (url: string) => [
    url,
    url.replace('/api/', '/%61pi/'),
    url.replace('/api/', '/%61%70%69/'),
    url.replace(/\/api\/(\w)/, (_, c: string) => `/api/%${c.charCodeAt(0).toString(16)}`),
  ];
  for (const [method, plain] of requests) {
    for (const url of encoded(plain)) {
      const response = await app.inject({
        method,
        url,
        payload: method === 'GET' ? undefined : {},
      });
      assert.equal(response.statusCode, 401, `${method} ${url}`);
      assert.deepEqual(response.json(), { error: 'unauthorized' });
      assert.equal(response.headers['cache-control'], 'no-store', `${method} ${url}`);
    }
  }
  assert.equal((await app.inject({ method: 'HEAD', url: '/%61pi/docs' })).statusCode, 401);
  for (const url of ['/API/docs', '//api/docs', '/api/docs/', '/%2561pi/docs']) {
    const response = await app.inject(url);
    assert.notEqual(response.statusCode, 200, url);
    assert.doesNotMatch(response.body, /openapi/, url);
  }
  const wrongToken = { token: 'x'.repeat(43) };
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/auth/invite', payload: wrongToken })).statusCode,
    404,
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/auth/code/session',
        payload: { code: 'ABCD-EFGH' },
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: '__Host-hangover_session=forged' },
      })
    ).statusCode,
    401,
  );
});

test('F1.1: the link page names the person, only "Sign in" sets a lasting cookie', async (t) => {
  const { app, db } = await setup(t);
  const token = bootstrapAdmin(db, new Date())!;
  const page = await app.inject({ method: 'POST', url: '/api/auth/invite', payload: { token } });
  assert.deepEqual(page.json(), { name: 'Administrator' });
  assert.equal(page.headers['set-cookie'], undefined);

  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/invite/session',
    payload: { token },
  });
  assert.equal(response.json().person.name, 'Administrator');
  const cookie = String(response.headers['set-cookie']);
  assert.match(
    cookie,
    /^__Host-hangover_session=[\w-]{43}; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax; Secure$/,
  );
  const me = await app.inject({ url: '/api/me', headers: { cookie: cookie.split(';')[0] } });
  assert.deepEqual(me.json().person.isAdmin, true);
  // The secret of a link stays in the fragment, which browsers send neither in requests nor as referrer.
  const created = await app.inject({
    method: 'POST',
    url: '/api/persons',
    headers: { cookie: cookie.split(';')[0] },
    payload: { name: 'Rasko' },
  });
  assert.match(created.json().inviteUrl, /^https:\/\/hangover\.test\/e#[\w-]{43}$/);
  // Without https the cookie keeps its plain name: __Host- requires Secure.
  const local = await setup(t, undefined, 'http://127.0.0.1:3199');
  const localSignIn = await local.app.inject({
    method: 'POST',
    url: '/api/auth/invite/session',
    payload: { token: bootstrapAdmin(local.db, new Date())! },
  });
  assert.match(
    String(localSignIn.headers['set-cookie']),
    /^hangover_session=[^;]+; .*SameSite=Lax$/,
  );

  const out = await app.inject({
    method: 'POST',
    url: '/api/auth/logout',
    headers: { cookie: cookie.split(';')[0] },
  });
  assert.match(String(out.headers['set-cookie']), /Max-Age=0/);
  assert.equal(
    (await app.inject({ url: '/api/me', headers: { cookie: cookie.split(';')[0] } })).statusCode,
    401,
  );
});

test('F1.5: a code shown on a signed-in device signs in the app on the home screen', async (t) => {
  const { app, db } = await setup(t);
  const cookie = await adminCookie(app, db);
  const code = await app.inject({ method: 'POST', url: '/api/auth/code', headers: { cookie } });
  assert.equal(code.statusCode, 200);
  const signIn = await app.inject({
    method: 'POST',
    url: '/api/auth/code/session',
    payload: { code: code.json().code },
  });
  assert.equal(signIn.json().person.name, 'Administrator');
  assert.match(String(signIn.headers['set-cookie']), /^__Host-hangover_session=/);
});

test('F2.12: participants see only their weekends, the administrator all', async (t) => {
  const { app, db } = await setup(t);
  const admin = await adminCookie(app, db);
  const created = await app.inject({
    method: 'POST',
    url: '/api/persons',
    headers: { cookie: admin },
    payload: { name: 'Pöl' },
  });
  assert.equal(created.statusCode, 201);
  const pol = created.json();
  const post = (payload: object) =>
    app.inject({ method: 'POST', url: '/api/weekends', headers: { cookie: admin }, payload });
  const own = (
    await post({
      title: 'Mit Pöl',
      participants: [{ personId: pol.person.id, role: 'participant' }],
    })
  ).json();
  const sandor = (
    await app.inject({
      method: 'POST',
      url: '/api/persons',
      headers: { cookie: admin },
      payload: { name: 'Sandor' },
    })
  ).json();
  const other = (
    await post({
      title: 'Ohne Pöl',
      participants: [{ personId: sandor.person.id, role: 'participant' }],
    })
  ).json();

  const polCookie = await signIn(app, tokenOf(pol.inviteUrl));
  const titles = async (cookie: string) =>
    (await app.inject({ url: '/api/weekends', headers: { cookie } }))
      .json()
      .weekends.map((w: { title: string }) => w.title)
      .sort();
  assert.deepEqual(await titles(polCookie), ['Mit Pöl']);
  assert.deepEqual(await titles(admin), ['Mit Pöl', 'Ohne Pöl']);
  assert.equal(
    (await app.inject({ url: `/api/weekends/${own.id}`, headers: { cookie: polCookie } }))
      .statusCode,
    200,
  );
  const hidden = await app.inject({
    url: `/api/weekends/${other.id}`,
    headers: { cookie: polCookie },
  });
  assert.equal(hidden.statusCode, 404);
  assert.deepEqual(hidden.json(), { error: 'not_found' });
  const forbidden = await app.inject({
    method: 'POST',
    url: '/api/weekends',
    headers: { cookie: polCookie },
    payload: { title: 'X' },
  });
  assert.deepEqual([forbidden.statusCode, forbidden.json()], [403, { error: 'forbidden' }]);
});

test('invalid input answers 400 with the error code validation', async (t) => {
  const { app, db } = await setup(t);
  const admin = await adminCookie(app, db);
  const response = await app.inject({
    method: 'POST',
    url: '/api/weekends',
    headers: { cookie: admin },
    payload: { title: 'X', startsOn: '2027-09-26', endsOn: '2027-09-23' },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'validation');
});

test('F11.1: /api/docs describes the endpoints of the frame as OpenAPI', async (t) => {
  const { app, db } = await setup(t);
  const cookie = await adminCookie(app, db);
  const docs = (await app.inject({ url: '/api/docs', headers: { cookie } })).json();
  assert.equal(docs.openapi, '3.1.0');
  assert.equal(docs.info.version, '1.2.3');
  const operations = Object.entries(docs.paths as Record<string, Record<string, unknown>>).flatMap(
    ([p, ops]) => Object.keys(ops).map((method) => `${method.toUpperCase()} ${p}`),
  );
  for (const expected of [
    'GET /api/health',
    'POST /api/auth/invite',
    'POST /api/auth/invite/session',
    'POST /api/auth/invite/code',
    'POST /api/auth/code',
    'POST /api/auth/code/session',
    'POST /api/auth/logout',
    'GET /api/me',
    'GET /api/persons',
    'POST /api/persons',
    'PATCH /api/persons/{personId}',
    'POST /api/persons/{personId}/invite',
    'GET /api/weekends',
    'POST /api/weekends',
    'GET /api/weekends/proposal',
    'GET /api/weekends/{weekendId}',
    'PATCH /api/weekends/{weekendId}',
    'PUT /api/weekends/{weekendId}/participants/{personId}',
    'DELETE /api/weekends/{weekendId}/participants/{personId}',
    'POST /api/weekends/{weekendId}/close',
  ]) {
    assert.ok(operations.includes(expected), expected);
  }
  assert.equal(operations.includes('GET /api/docs'), false);
  const create = docs.paths['/api/weekends'].post;
  assert.equal(
    create.requestBody.content['application/json'].schema.properties.title.type,
    'string',
  );
  assert.deepEqual(docs.paths['/api/health'].get.security, []);
});

test('security headers on every response', async (t) => {
  const script = `
      document.documentElement.dataset.theme = 'dark';
    `;
  const webRoot = webRootWith(t, `<!doctype html><head><script>${script}</script></head>`);
  writeFileSync(path.join(webRoot, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const { app } = await setup(t, webRoot);
  const hash = createHash('sha256').update(script).digest('base64');
  for (const url of ['/', '/e', '/favicon.svg', '/api/health', '/api/weekends', '/api/unknown']) {
    const { headers } = await app.inject(url);
    const csp = String(headers['content-security-policy']);
    assert.match(csp, /default-src 'self'/, url);
    assert.ok(
      csp.includes(`script-src 'self' 'wasm-unsafe-eval' 'sha256-${hash}'`),
      `${url}: ${csp}`,
    );
    assert.match(csp, /img-src 'self' data: blob:;/, url);
    assert.match(csp, /frame-ancestors 'none'/, url);
    assert.equal(headers['x-content-type-options'], 'nosniff', url);
    assert.equal(headers['referrer-policy'], 'no-referrer', url);
  }
});

test('Strict-Transport-Security only with https', async (t) => {
  const webRoot = webRootWith(t, '<!doctype html><head></head>');
  writeFileSync(path.join(webRoot, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const urls = ['/', '/favicon.svg', '/api/health', '/api/weekends', '/api/unknown'];
  const production = (await setup(t, webRoot)).app;
  for (const url of urls) {
    const { headers } = await production.inject(url);
    assert.equal(headers['strict-transport-security'], 'max-age=31536000', url);
  }
  const development = (await setup(t, webRoot, 'http://localhost:3000')).app;
  for (const url of urls) {
    const { headers } = await development.inject(url);
    assert.equal(headers['strict-transport-security'], undefined, url);
  }
});

test('changes are accepted only as JSON from the own origin', async (t) => {
  const { app, db } = await setup(t);
  const admin = await adminCookie(app, db);
  const created = await app.inject({
    method: 'POST',
    url: '/api/persons',
    headers: { cookie: admin, origin: BASE_URL },
    payload: { name: 'Pöl' },
  });
  assert.equal(created.statusCode, 201);
  const pol = created.json();
  const polCookie = await signIn(app, tokenOf(pol.inviteUrl));
  const replace = (headers: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url: `/api/persons/${pol.person.id}/invite`,
      headers: { cookie: admin, ...headers },
      body: 'x',
    });
  // A page of another subdomain of the same site sends text/plain without a preflight.
  const foreign = await replace({
    'content-type': 'text/plain',
    origin: 'https://other.hangover.test',
  });
  assert.deepEqual([foreign.statusCode, foreign.json()], [403, { error: 'forbidden' }]);
  const plain = await replace({ 'content-type': 'text/plain', origin: BASE_URL });
  assert.equal(plain.statusCode, 415);
  const form = await replace({ 'content-type': 'application/x-www-form-urlencoded' });
  assert.equal(form.statusCode, 415);
  assert.equal(
    (await app.inject({ url: '/api/me', headers: { cookie: polCookie } })).statusCode,
    200,
    'the link of Pöl was not replaced',
  );
  for (const origin of ['null', 'http://localhost:5173', 'https://hangover.test.evil']) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: admin, origin },
    });
    assert.equal(response.statusCode, 403, origin);
  }
  // Reading stays possible from anywhere the cookie goes; scripts without Origin may change.
  const read = await app.inject({
    url: '/api/me',
    headers: { cookie: admin, origin: 'https://other.hangover.test' },
  });
  assert.equal(read.statusCode, 200);
  const script = await app.inject({
    method: 'POST',
    url: `/api/persons/${pol.person.id}/invite`,
    headers: { cookie: admin },
  });
  assert.equal(script.statusCode, 200);

  // In development BASE_URL uses http, and the UI of Vite runs on localhost.
  const dev = await setup(t, undefined, 'http://127.0.0.1:3000');
  const devAdmin = await adminCookie(dev.app, dev.db);
  for (const [origin, status] of [
    ['http://localhost:5173', 200],
    ['http://127.0.0.1:3000', 200],
    ['https://localhost:5173', 403],
    ['http://other.test', 403],
  ] as const) {
    const response = await dev.app.inject({
      method: 'POST',
      url: '/api/auth/code',
      headers: { cookie: devAdmin, origin },
    });
    assert.equal(response.statusCode, status, origin);
  }
});

test('failed sign-in attempts are limited per address', async (t) => {
  const { app, db } = await setup(t);
  const token = bootstrapAdmin(db, new Date())!;
  const attempt = (remoteAddress: string, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/code/session',
      payload: { code: 'ABCD-EFGH' },
      remoteAddress,
      headers,
    });
  for (let i = 0; i < SIGN_IN_FAILURES; i++) {
    assert.equal((await attempt('198.51.100.7')).statusCode, 404, `attempt ${i + 1}`);
  }
  const blocked = await attempt('198.51.100.7');
  assert.deepEqual([blocked.statusCode, blocked.json()], [429, { error: 'too_many_requests' }]);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  const link = await app.inject({
    method: 'POST',
    url: '/api/auth/invite/session',
    payload: { token },
    remoteAddress: '198.51.100.7',
  });
  assert.equal(link.statusCode, 429, 'all sign-in endpoints of the address wait');
  assert.equal((await attempt('198.51.100.8')).statusCode, 404, 'other addresses go on');
  // Behind Nginx the address is the last entry of X-Forwarded-For.
  const proxied = await attempt('172.18.0.1', { 'x-forwarded-for': '10.0.0.1, 198.51.100.7' });
  assert.equal(proxied.statusCode, 429);
  const other = await attempt('172.18.0.1', { 'x-forwarded-for': '198.51.100.7, 203.0.113.5' });
  assert.equal(other.statusCode, 404);
  // Signed-in routes are not counted.
  const admin = await signIn(app, token);
  assert.equal((await app.inject({ url: '/api/me', headers: { cookie: admin } })).statusCode, 200);
});
