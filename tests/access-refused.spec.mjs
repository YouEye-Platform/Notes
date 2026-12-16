import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

// A person whose access to Notes was taken away keeps a Notes cookie in their browser. Every route refuses it once
// YouEye ID's session check says no (or a back-channel logout arrived: getSession, admission-acting-user.spec), and
// the sign-in that follows ends on a page that says why, not in a loop through YouEye ID.
const root = join(import.meta.dirname, '..');
const require = createRequire(join(root, 'package.json'));
const { NextRequest } = require('next/server');
const read = (path) => readFileSync(join(root, path), 'utf8');

function load(path, mocks, extras = {}) {
  const code = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: (name) => mocks[name] ?? require(name), URL, URLSearchParams, Request,
    Response, Headers, TextEncoder, AbortSignal, ...extras });
  return exports;
}

function files(dir, name) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(`${dir}/${e.name}`, name) : e.name === name ? [`${dir}/${e.name}`] : []);
}
// src/app/api/notes/[id]/route.ts -> /api/notes/x
// A route group's folder, (app), is not part of the URL.
const urlPath = (file) => '/' + relative(join(root, 'src/app'), join(root, file)).split('/').filter((s) => !/^\(.*\)$/.test(s)).join('/')
  .replace(/\/(route\.ts|page\.tsx)$/, '')
  .replace(/^(route\.ts|page\.tsx)$/, '').replace(/\[[^\]]+\]/g, 'x');

const proxySource = read('src/proxy.ts');
const appPublic = JSON.parse(proxySource.match(/publicRoutes:\s*(\[[^\]]*\])/)[1].replace(/'/g, '"'));
const env = { JWT_SECRET: 'x'.repeat(32), IDENTITY_URL: 'https://id.example', IDENTITY_CLIENT_ID: 'youeye-app-notes',
  IDENTITY_CLIENT_SECRET: 'fixture', NOTES_EXTERNAL_URL: 'https://notes.example.test' };
let identityAnswer = 204;
const { createCanvasProxy } = load('src/lib/proxy/index.ts', {
  jose: { jwtVerify: async () => ({ payload: { userId: 'person', identitySessionId: 'sid', iat: 100 } }) },
  '../security/same-origin': load('src/lib/security/same-origin.ts', {}),
}, { process: { env }, fetch: async () => new Response(null, { status: identityAnswer }) });
const proxy = createCanvasProxy({ appId: 'ye-notes', publicRoutes: appPublic });
const isPublic = (path) => [
  '/api/auth/sso', '/api/auth/callback', '/api/auth/logout', '/api/auth/backchannel-logout', '/api/health',
  '/api/manifest', '/no-access', '/offline', ...appPublic, // /offline: the service worker's page, no data
].some((r) => path === r || (r.endsWith('/') && path.startsWith(r)));
const request = (path) => new NextRequest(`https://notes.example.test${path}`, {
  headers: { cookie: 'ye-notes-session=kept-cookie' },
});

const apiRoutes = files('src/app/api', 'route.ts');
const pages = files('src/app', 'page.tsx').filter((file) => !file.startsWith('src/app/api/'));

test('every private route and page refuses a kept cookie once YouEye ID says the session may no longer use Notes', async () => {
  assert.ok(apiRoutes.length > 15 && pages.length > 5, 'the routes are found');
  assert.ok(pages.map(urlPath).includes('/') && pages.map(urlPath).every((path) => !path.includes('(')), 'the pages are checked at their URLs (a route group adds nothing)');
  for (const file of [...apiRoutes, ...pages]) {
    const path = urlPath(file);
    if (isPublic(path)) continue;
    identityAnswer = 204;
    assert.equal((await proxy(request(path))).status, 200, `${path} opens with a live session`);
    identityAnswer = 401;
    const refused = await proxy(request(path));
    if (path.startsWith('/api/')) {
      assert.equal(refused.status, 401, `${path} answers 401`);
    } else {
      assert.equal(refused.status, 307, `${path} starts a new sign-in`);
      assert.equal(refused.headers.get('location'), 'https://notes.example.test/api/auth/sso');
    }
    assert.match(refused.headers.get('set-cookie') ?? '', /ye-notes-session=;/, `${path} drops the kept cookie`);
  }
});

// Routes that hold nobody's data: they answer the same to anyone the proxy let through.
const NO_PERSON = new Set(['/api/pwa/icon', '/api/health', '/api/manifest']);
test('every route that serves a person reads them through the session check, never the cookie alone', () => {
  for (const file of apiRoutes) {
    const path = urlPath(file);
    if (NO_PERSON.has(path) || path.startsWith('/api/auth/') || path.startsWith('/api/notes/shared/')) continue;
    const source = read(file);
    assert.ok(/getSession\(/.test(source) || /from "@\/lib\/routes\/(notifications|settings)"/.test(source),
      `${path} reads the person with getSession (session check and delivered logouts)`);
    assert.doesNotMatch(source, /verifySession|jwtVerify|cookies\(\)/, `${path} never trusts the cookie by itself`);
  }
  for (const lib of ['src/lib/routes/notifications/index.ts', 'src/lib/routes/settings/index.ts']) {
    assert.match(read(lib), /getSession\(/, lib);
  }
});

const sessionModule = { createSession: async () => 'session-token', verifySession: async () => null,
  checkIdentitySession: async () => 'live', sessionCookieName: (id) => `${id}-session` };
const auth = load('src/lib/routes/auth/index.ts', {
  '../../auth/identity': { getOAuthConfig: () => ({}), buildAuthorizeUrl: () => 'https://id.example/authorize',
    exchangeCodeForToken: async () => { throw new Error('no code to exchange'); }, fetchUserInfo: async () => null,
    generateOAuthState: () => 'state' },
  '../../auth/session': sessionModule,
  '../../auth/admin': { isYouEyeAdmin: () => false },
}, { process: { env } });
const callback = auth.createCallbackHandler({ appId: 'ye-notes', externalUrlEnv: 'NOTES_EXTERNAL_URL' });

test('YouEye ID refusing the sign-in ends on the no-access page, not a new sign-in', async () => {
  for (const query of ['error=access_denied&error_description=No&state=state', 'error=access_denied&state=state', 'error=server_error&state=state']) {
    const response = await callback(new NextRequest(`https://notes.example.test/api/auth/callback?${query}`, {
      headers: { cookie: 'ye-notes-oauth-state=state; ye-notes-oauth-redirect=/notes' },
    }));
    assert.equal(response.status, 307, query);
    assert.equal(response.headers.get('location'), 'https://notes.example.test/no-access', query);
    const cookies = response.headers.get('set-cookie') ?? '';
    assert.match(cookies, /ye-notes-oauth-state=;/);
    assert.match(cookies, /ye-notes-oauth-redirect=;/);
    assert.doesNotMatch(cookies, /ye-notes-session=session-token/, 'nobody is signed in');
  }
  // A callback without an answer, and an error that isn't the answer to this browser's sign-in (no state, another
  // state, no state cookie: a link from elsewhere), start the sign-in again, as before.
  const restarts = [
    new NextRequest('https://notes.example.test/api/auth/callback'),
    new NextRequest('https://notes.example.test/api/auth/callback?error=access_denied', { headers: { cookie: 'ye-notes-oauth-state=state' } }),
    new NextRequest('https://notes.example.test/api/auth/callback?error=access_denied&state=other', { headers: { cookie: 'ye-notes-oauth-state=state' } }),
    new NextRequest('https://notes.example.test/api/auth/callback?error=access_denied&state=state'),
  ];
  for (const plain of restarts) {
    assert.equal((await callback(plain)).headers.get('location'), 'https://notes.example.test/api/auth/sso', plain.url);
  }
});

test('the no-access page opens without a session and says why, with the dashboard and a new try', async () => {
  identityAnswer = 401;
  assert.equal((await proxy(new NextRequest('https://notes.example.test/no-access'))).status, 200);
  assert.equal((await proxy(request('/no-access'))).status, 200, 'a refused cookie does not loop either');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const english = JSON.parse(read('messages/en.json')).interface;
  const page = load('src/app/(app)/no-access/page.tsx', {
    'next-intl/server': { getTranslations: async () => (key) => english[key] ?? `missing ${key}` },
    '@/lib/routes/auth': auth,
  }, { process: { env } });
  const html = renderToStaticMarkup(await page.default());
  assert.doesNotMatch(html, /missing /);
  assert.match(html, /Notes can(&#x27;|')t sign you in/);
  assert.match(html, /doesn(&#x27;|')t have access to Notes/);
  assert.match(html, /href="https:\/\/example.test\/"/);
  assert.match(html, /href="\/api\/auth\/sso"/);
  assert.ok(React);
});
