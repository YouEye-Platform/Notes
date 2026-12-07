import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Sign-out: the app's own client id, the dashboard as the registered post-logout
// redirect (trailing slash), id_token_hint only for the session being ended, and no
// shared logout cookie on the parent domain.
const root = join(import.meta.dirname, '..');
const require = createRequire(join(root, 'package.json'));
const { NextRequest } = require('next/server');
const { SignJWT } = require('jose');

function load(path, mocks) {
  const code = ts.transpileModule(readFileSync(join(root, path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const loaded = { exports: {} };
  new Function('exports', 'require', 'module', code)(loaded.exports, (name) => mocks[name] ?? require(name), loaded);
  return loaded.exports;
}

const APP_ID = 'ye-notes';
const EXTERNAL_URL_ENV = 'NOTES_EXTERNAL_URL';
const SESSION_COOKIE = 'ye-notes-session';
const ID_TOKEN_COOKIE = 'ye-notes-id-token';

const key = new TextEncoder().encode('k'.repeat(32));
const jwt = (claims) => new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).sign(key);
const realSession = load('src/lib/auth/session.ts', { 'next/headers': { cookies: async () => ({}) }, '../db/client': { getOne: async () => null } });
let session = null;
let identity = 'live';
const sessionModule = {
  createSession: async () => 'session-token',
  verifySession: async (token) => (token === 'session-token' ? session : null),
  checkIdentitySession: async () => identity,
  sessionCookieName: realSession.sessionCookieName,
};
const auth = load('src/lib/routes/auth/index.ts', {
  '../../auth/identity': load('src/lib/auth/identity.ts', {}),
  '../../auth/session': sessionModule,
  '../../auth/admin': { isYouEyeAdmin: () => false },
});

const env = {
  IDENTITY_URL: 'https://id.example.test',
  IDENTITY_CLIENT_ID: 'youeye-app-notes',
  IDENTITY_CLIENT_SECRET: 'secret',
  [EXTERNAL_URL_ENV]: 'https://notes.example.test',
};
function withEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(values)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
}
const logout = auth.createLogoutHandler({ appId: APP_ID, externalUrlEnv: EXTERNAL_URL_ENV });
function logoutRequest(cookies, headers = {}) {
  return new NextRequest('https://notes.example.test/api/auth/logout', {
    method: 'POST',
    headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
  });
}

test('the dashboard is https://<domain>/ with its trailing slash', () => {
  assert.equal(auth.postLogoutRedirectUri('https://notes.example.test'), 'https://example.test/');
  assert.equal(auth.postLogoutRedirectUri('https://notes.box.example.org/'), 'https://box.example.org/');
  assert.equal(auth.postLogoutRedirectUri(''), null);
});

test('logout names the client from IDENTITY_CLIENT_ID and the registered redirect', () => withEnv(env, async () => {
  session = { identitySessionId: 'sid-1' };
  const res = await logout(logoutRequest({ [SESSION_COOKIE]: 'session-token' }));
  const { redirect } = await res.json();
  const url = new URL(redirect);
  assert.equal(url.origin + url.pathname, 'https://id.example.test/application/o/youeye-app-notes/end-session/');
  assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'https://example.test/');
  assert.equal(url.searchParams.get('id_token_hint'), null);
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.some((c) => c.startsWith(`${SESSION_COOKIE}=;`)), cookies.join('\n'));
  assert.ok(!cookies.some((c) => c.includes('ye-logout-ts')), cookies.join('\n'));
}));

test('without the external URL setting, the dashboard comes from the forwarded host', () =>
  withEnv({ ...env, [EXTERNAL_URL_ENV]: undefined, NEXT_PUBLIC_APP_URL: undefined, APP_URL: undefined }, async () => {
    session = null;
    const res = await logout(logoutRequest({}, { host: 'notes.example.test', 'x-forwarded-proto': 'https' }));
    const url = new URL((await res.json()).redirect);
    assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'https://example.test/');
  }));

test('id_token_hint only when the kept token names the session being ended', () => withEnv(env, async () => {
  session = { identitySessionId: 'sid-1' };
  const matching = await jwt({ sid: 'sid-1' });
  let res = await logout(logoutRequest({ [SESSION_COOKIE]: 'session-token', [ID_TOKEN_COOKIE]: matching }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), matching);
  const deleted = res.headers.getSetCookie().find((c) => c.startsWith(`${ID_TOKEN_COOKIE}=`));
  assert.match(deleted, new RegExp(`^${ID_TOKEN_COOKIE}=; Path=/api/auth/logout; Expires=Thu, 01 Jan 1970`));

  res = await logout(logoutRequest({ [SESSION_COOKIE]: 'session-token', [ID_TOKEN_COOKIE]: await jwt({ sid: 'other' }) }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), null);

  res = await logout(logoutRequest({ [ID_TOKEN_COOKIE]: matching }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), null, 'no session, no hint');

  res = await logout(logoutRequest({ [SESSION_COOKIE]: 'session-token', [ID_TOKEN_COOKIE]: 'not-a-jwt' }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), null);
}));

test('the callback keeps the ID token for the logout route only', () => withEnv(env, async () => {
  let idToken = 'header.payload.signature';
  const mocks = {
    '../../auth/identity': {
      getOAuthConfig: () => ({ clientId: 'youeye-app-notes' }),
      exchangeCodeForToken: async () => ({ access_token: 'a', id_token: idToken }),
      fetchUserInfo: async () => ({ sub: 'u1', sid: 'sid-1', preferred_username: 'tester', groups: [] }),
    },
    '../../auth/session': sessionModule,
    '../../auth/admin': { isYouEyeAdmin: () => false },
  };
  const { createCallbackHandler } = load('src/lib/routes/auth/index.ts', mocks);
  const callback = createCallbackHandler({ appId: APP_ID, externalUrlEnv: EXTERNAL_URL_ENV });
  const callbackRequest = () => new NextRequest('https://notes.example.test/api/auth/callback?code=c&state=s', {
    headers: { cookie: `${APP_ID}-oauth-state=s` },
  });
  let cookies = (await callback(callbackRequest())).headers.getSetCookie();
  const kept = cookies.find((c) => c.startsWith(`${ID_TOKEN_COOKIE}=`));
  assert.ok(kept, cookies.join('\n'));
  assert.match(kept, new RegExp(`^${ID_TOKEN_COOKIE}=header\\.payload\\.signature; Path=/api/auth/logout;`));
  assert.match(kept, /Max-Age=2592000/);
  assert.match(kept, /HttpOnly/);
  assert.match(kept, /Secure/);
  assert.match(kept, /SameSite=lax/i);
  assert.ok(cookies.some((c) => c.startsWith(`${SESSION_COOKIE}=session-token; Path=/;`)));

  idToken = 'x'.repeat(3801);
  cookies = (await callback(callbackRequest())).headers.getSetCookie();
  assert.match(cookies.find((c) => c.startsWith(`${ID_TOKEN_COOKIE}=`)), /^[^=]+=; Path=\/api\/auth\/logout; Expires=Thu, 01 Jan 1970/,
    'a token too big for a cookie is not kept');
}));

test('the logout route hands the request to the handler', () => {
  const route = readFileSync(join(root, 'src/app/api/auth/logout/route.ts'), 'utf8');
  assert.match(route, /export const POST = createLogoutHandler\(/);
});

test('a session already ended in YouEye ID goes straight to the dashboard', () => withEnv(env, async () => {
  // Signed out in another app (or the dashboard) first: YouEye ID refuses a hint for a session it no longer has.
  session = { identitySessionId: 'sid-1' };
  const matching = await jwt({ sid: 'sid-1' });
  const cookies = { 'ye-notes-session': 'session-token', 'ye-notes-id-token': matching };
  identity = 'ended';
  try {
    let res = await logout(logoutRequest(cookies));
    assert.equal((await res.json()).redirect, 'https://example.test/');
    assert.ok(res.headers.getSetCookie().some((c) => c.startsWith('ye-notes-session=;')));
    assert.ok(res.headers.getSetCookie().some((c) => c.startsWith('ye-notes-id-token=; Path=/api/auth/logout;')));

    identity = 'unknown'; // YouEye ID did not answer: end-session without a hint can't be refused
    res = await logout(logoutRequest(cookies));
    const url = new URL((await res.json()).redirect);
    assert.equal(url.pathname, '/application/o/youeye-app-notes/end-session/');
    assert.equal(url.searchParams.get('id_token_hint'), null);
    assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'https://example.test/');

    identity = 'live';
    res = await logout(logoutRequest(cookies));
    assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), matching);
  } finally {
    identity = 'live';
  }
}));

test('checkIdentitySession: 204 live, 401 ended, anything else unknown', () => withEnv(env, async () => {
  const { checkIdentitySession } = load('src/lib/auth/session.ts', { 'next/headers': { cookies: async () => ({}) }, '../db/client': { getOne: async () => null } });
  const saved = globalThis.fetch;
  const calls = [];
  let answer = () => new Response(null, { status: 204 });
  globalThis.fetch = async (url, options) => { calls.push({ url, headers: options.headers }); return answer(); };
  try {
    const live = { userId: 'u1', identitySessionId: 'sid-1', iat: 100 };
    assert.equal(await checkIdentitySession(live), 'live');
    assert.equal(calls[0].url, 'https://id.example.test/identity/session/check');
    assert.equal(calls[0].headers['x-youeye-expected-sid'], 'sid-1');
    assert.equal(calls[0].headers['x-youeye-session-issued-at'], '100');
    answer = () => new Response(null, { status: 401 });
    assert.equal(await checkIdentitySession(live), 'ended');
    answer = () => new Response(null, { status: 502 });
    assert.equal(await checkIdentitySession(live), 'unknown');
    answer = () => { throw new TypeError('fetch failed'); };
    assert.equal(await checkIdentitySession(live), 'unknown');
    assert.equal(await checkIdentitySession({ userId: 'u1', iat: 100 }), 'unknown');
  } finally {
    globalThis.fetch = saved;
  }
}));

test('a post-login redirect stays on this app: //evil.example/x lands on the home page', () => withEnv(env, async () => {
  const appUrl = env[EXTERNAL_URL_ENV];
  const sso = auth.createSSOHandler({ appId: APP_ID, externalUrlEnv: EXTERNAL_URL_ENV });
  const kept = async (redirect) => (await sso(new NextRequest(`${appUrl}/api/auth/sso?redirect=${encodeURIComponent(redirect)}`)))
    .headers.getSetCookie().some((c) => c.startsWith(`${APP_ID}-oauth-redirect=`));
  assert.equal(await kept('/embed/settings'), true);
  for (const redirect of ['//evil.example/x', '/\\evil.example/x', 'https://evil.example/x', 'embed/settings']) {
    assert.equal(await kept(redirect), false, redirect);
  }

  const { createCallbackHandler } = load('src/lib/routes/auth/index.ts', {
    '../../auth/identity': {
      getOAuthConfig: () => ({ clientId: env.IDENTITY_CLIENT_ID }),
      exchangeCodeForToken: async () => ({ access_token: 'a' }),
      fetchUserInfo: async () => ({ sub: 'u1', sid: 'sid-1', preferred_username: 'tester', groups: [] }),
    },
    '../../auth/session': sessionModule,
    '../../auth/admin': { isYouEyeAdmin: () => false },
  });
  const callback = createCallbackHandler({ appId: APP_ID, externalUrlEnv: EXTERNAL_URL_ENV });
  const landing = async (redirect) => (await callback(new NextRequest(`${appUrl}/api/auth/callback?code=c&state=s`, {
    headers: { cookie: `${APP_ID}-oauth-state=s; ${APP_ID}-oauth-redirect=${redirect}` },
  }))).headers.get('location');
  assert.equal(await landing('/embed/settings'), `${appUrl}/embed/settings`);
  assert.equal(await landing('//evil.example/x'), `${appUrl}/`);
  assert.equal(await landing('/\\evil.example/x'), `${appUrl}/`);

  // No external URL setting: the callback address comes from the forwarded host, never a relative one.
  await withEnv({ [EXTERNAL_URL_ENV]: undefined, NEXT_PUBLIC_APP_URL: undefined, APP_URL: undefined }, async () => {
    const res = await sso(new NextRequest('http://0.0.0.0:3000/api/auth/sso', {
      headers: { host: new URL(appUrl).host, 'x-forwarded-proto': 'https' },
    }));
    assert.equal(new URL(res.headers.get('location')).searchParams.get('redirect_uri'), `${appUrl}/api/auth/callback`);
  });
}));

test('sign-in and sign-out name the cookie the middleware reads, with YOUEYE_APP_ID unset', () =>
  withEnv({ ...env, YOUEYE_APP_ID: undefined, JWT_SECRET: 'j'.repeat(32) }, async () => {
    const { createCanvasMiddleware } = load('src/lib/middleware/index.ts', {
      '../security/same-origin': load('src/lib/security/same-origin.ts', {}),
    });
    const request = new NextRequest(`${env[EXTERNAL_URL_ENV]}/api/private`);
    const asked = [];
    const get = request.cookies.get.bind(request.cookies);
    request.cookies.get = (name) => { asked.push(name); return get(name); };
    assert.equal((await createCanvasMiddleware({ appId: APP_ID })(request)).status, 401);
    assert.deepEqual(asked, [SESSION_COOKIE]);

    session = { identitySessionId: 'sid-1' };
    const res = await logout(logoutRequest({ [SESSION_COOKIE]: 'session-token' }));
    assert.ok(res.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=;`)));
    assert.equal(realSession.sessionCookieName(APP_ID), SESSION_COOKIE);
    assert.equal(realSession.sessionCookieName(APP_ID.replace(/^ye-/, '')), SESSION_COOKIE, 'no double prefix');
  }));

test('no shared logout cookie anywhere in the source', () => {
  const walk = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
  const hits = walk('src').filter((path) => readFileSync(join(root, path), 'utf8').includes('ye-logout-ts'));
  assert.deepEqual(hits, []);
});
