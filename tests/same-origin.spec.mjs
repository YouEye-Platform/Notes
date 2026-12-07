import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Same-origin writes: every app on a box is same-site with every other, so the
// middleware refuses a POST, PUT, PATCH or DELETE whose Origin is not the app's own,
// before anything else (public routes such as /api/auth/logout included).
const root = join(import.meta.dirname, '..');
const require = createRequire(join(root, 'package.json'));
const { NextRequest } = require('next/server');

function load(path, mocks = {}) {
  const code = ts.transpileModule(readFileSync(join(root, path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const loaded = { exports: {} };
  new Function('exports', 'require', 'module', code)(loaded.exports, (name) => mocks[name] ?? require(name), loaded);
  return loaded.exports;
}

const sameOrigin = load('src/lib/security/same-origin.ts');
const { createCanvasMiddleware } = load('src/lib/middleware/index.ts', { '../security/same-origin': sameOrigin });
const middleware = createCanvasMiddleware({
  appId: 'ye-notes',
  publicRoutes: ['/api/notes/shared/', '/shared/', '/embed/timeline/', '/embed/widget/'],
});

// Behind the box's reverse proxy the app sees http and the proxy's X-Forwarded-Proto.
function request(path, { method = 'POST', headers = {} } = {}) {
  return new NextRequest(`http://notes.example.test${path}`, {
    method,
    headers: { host: 'notes.example.test', 'x-forwarded-proto': 'https', ...headers },
  });
}
const check = (headers) => sameOrigin.isSameOriginRequest(request('/api/notes', { headers }));

test('Origin must be the app\'s own scheme and host', () => {
  assert.equal(check({ origin: 'https://notes.example.test' }), true);
  assert.equal(check({ origin: 'https://evil.example' }), false);
  assert.equal(check({ origin: 'https://wiki.example.test' }), false, 'another app on the box');
  assert.equal(check({ origin: 'http://notes.example.test' }), false, 'http is not https');
  assert.equal(check({ origin: 'null' }), false);
});

test('without Origin, Sec-Fetch-Site decides; a server call carries neither', () => {
  assert.equal(check({ 'sec-fetch-site': 'cross-site' }), false);
  assert.equal(check({ 'sec-fetch-site': 'same-site' }), false);
  assert.equal(check({ 'sec-fetch-site': 'same-origin' }), true);
  assert.equal(check({ 'sec-fetch-site': 'none' }), true);
  assert.equal(check({}), true);
});

test('the middleware refuses a cross-site write first, public routes included', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const path of ['/api/auth/logout', '/api/auth/backchannel-logout', '/api/notes', '/api/notes/shared/x',
      '/embed/widget/x', '/_next/data']) {
      const res = await middleware(request(path, { method, headers: { origin: 'https://evil.example' } }));
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.deepEqual(await res.json(), { error: 'Cross-site request refused' });
    }
  }
});

test('same-origin writes and every GET go on as before', async () => {
  let res = await middleware(request('/api/auth/logout', { headers: { origin: 'https://notes.example.test' } }));
  assert.equal(res.headers.get('x-middleware-next'), '1', 'public route passes');
  res = await middleware(request('/api/notes', { headers: { origin: 'https://notes.example.test' } }));
  assert.equal(res.status, 401, 'no session: the auth check answers, not the guard');
  res = await middleware(request('/api/inter-app/provide'));
  assert.notEqual(res.status, 403, 'a server call without Origin is not refused by the guard');
  res = await middleware(request('/embed/widget/x', { method: 'GET', headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } }));
  assert.equal(res.headers.get('x-middleware-next'), '1', 'GET is never refused');
});

test('YouEye ID\'s back-channel logout (a server call without Origin) reaches its route', async () => {
  const res = await middleware(request('/api/auth/backchannel-logout', {
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  }));
  assert.equal(res.headers.get('x-middleware-next'), '1');
});
