import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chownSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const pg = require('pg');
const SETUP = 'runMigrations';
const SETUP_LOCK = 0x4e6f7465;
const FIRST_TABLE = 'folders';
// Two tables that one delete locks, through a foreign key where the app has one.
const PAIR = ['folders', 'notes'];

// Each call loads the two modules afresh, as another process of the app would.
function loadApp(pgModule, url) {
  const load = (name, imports) => {
    const source = readFileSync(new URL(`../src/lib/db/${name}.ts`, import.meta.url), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    const exports = {};
    new Function('exports', 'require', 'process', code)(
      exports, (id) => imports[id], { env: { DATABASE_URL: url } },
    );
    return exports;
  };
  const client = load('client', { pg: pgModule });
  return { client, migrate: load('migrate', { './client': client }) };
}

// ── Without a database ──────────────────────────────────────

function fakePg({ failOnce } = {}) {
  const seen = { connections: 0, released: [], statements: [] };
  let fail = failOnce;
  class Pool {
    async connect() {
      seen.connections += 1;
      return {
        on() {}, off() {},
        release(error) { seen.released.push(error); },
        async query(text) {
          await sleep(0);
          seen.statements.push(text.trim());
          if (fail && text.includes(fail)) { fail = undefined; throw new Error('refused'); }
          return { rows: [] };
        },
      };
    }
  }
  return { seen, module: { Pool } };
}

test('requests that arrive together share one setup, behind the lock, on one connection', async () => {
  const { seen, module } = fakePg();
  const { migrate } = loadApp(module, 'postgres://unused');
  await Promise.all(Array.from({ length: 20 }, () => migrate[SETUP]()));
  await migrate[SETUP]();
  assert.equal(seen.connections, 1);
  assert.match(seen.statements[0], new RegExp(`pg_advisory_lock\\(${SETUP_LOCK}\\)`));
  const created = seen.statements.filter((text) => text.startsWith('CREATE'));
  assert.ok(created.length > 0);
  assert.equal(new Set(created).size, created.length);
  assert.deepEqual(seen.released, [true], 'the connection is closed, which gives up the lock');
});

test('a failed setup fails its callers and gives up the lock, and the next request runs it again', async () => {
  const { seen, module } = fakePg({ failOnce: 'CREATE INDEX' });
  const { migrate } = loadApp(module, 'postgres://unused');
  const first = await Promise.allSettled([migrate[SETUP](), migrate[SETUP]()]);
  assert.deepEqual(first.map(({ status }) => status), ['rejected', 'rejected']);
  assert.deepEqual(seen.released, [true]);
  await migrate[SETUP]();
  assert.equal(seen.connections, 2);
});

// ── On a throwaway PostgreSQL ───────────────────────────────

function postgresBin() {
  const root = '/usr/lib/postgresql';
  const versions = existsSync(root) ? readdirSync(root).sort((a, b) => Number(b) - Number(a)) : [];
  return [...versions.map((version) => join(root, version, 'bin')), ...(process.env.PATH ?? '').split(':')]
    .find((dir) => dir && existsSync(join(dir, 'initdb')) && existsSync(join(dir, 'pg_ctl')));
}

const bin = postgresBin();
const live = { skip: bin ? false : 'PostgreSQL is not installed here' };
let folder;
let databases = 0;

// PostgreSQL refuses to run as root.
function run(program, args) {
  const root = process.getuid() === 0;
  const command = [join(bin, program), ...args];
  if (root) command.unshift('runuser', '-u', 'postgres', '--');
  execFileSync(command[0], command.slice(1), { cwd: '/', stdio: ['ignore', 'ignore', 'inherit'] });
}

const url = (database) => `postgresql://postgres@localhost/${database}?host=${encodeURIComponent(folder)}`;

before(() => {
  if (!bin) return;
  folder = mkdtempSync(join(tmpdir(), 'schema-setup-'));
  if (process.getuid() === 0) {
    const id = (flag) => Number(execFileSync('id', [flag, 'postgres'], { encoding: 'utf8' }));
    chownSync(folder, id('-u'), id('-g'));
  }
  run('initdb', ['-D', join(folder, 'data'), '-A', 'trust', '-U', 'postgres', '--no-sync']);
  run('pg_ctl', ['-D', join(folder, 'data'), '-w', '-l', join(folder, 'log'),
    '-o', `-k ${folder} -c listen_addresses= -c shared_buffers=16MB -c fsync=off`, 'start']);
});

after(() => {
  if (!folder) return;
  try { run('pg_ctl', ['-D', join(folder, 'data'), '-m', 'immediate', '-w', 'stop']); } catch { /* never started */ }
  rmSync(folder, { recursive: true, force: true });
});

// One empty database, an admin connection to it, and app processes that note their statements.
async function withDatabase(work) {
  const name = `setup_${databases += 1}`;
  const server = new pg.Client({ connectionString: url('postgres') });
  await server.connect();
  await server.query(`CREATE DATABASE ${name}`);
  await server.end();
  const admin = new pg.Client({ connectionString: url(name) });
  await admin.connect();
  const pools = [];
  const start = () => {
    const statements = [];
    class Client extends pg.Client {
      query(text, ...rest) {
        if (typeof text === 'string') statements.push(text.trim());
        return super.query(text, ...rest);
      }
    }
    class Pool extends pg.Pool {
      constructor(options) { super({ ...options, Client }); pools.push(this); }
    }
    return { statements, ...loadApp({ Pool }, url(name)) };
  };
  try {
    await work({ admin, start });
  } finally {
    await Promise.all(pools.map((pool) => pool.end()));
    await admin.end();
  }
}

const tables = async (admin) => (await admin.query(
  `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows.map((row) => row.tablename);

async function waitForLockWaiter(admin, type = 'advisory') {
  for (let i = 0; i < 200; i += 1) {
    const { rows } = await admin.query(`SELECT pid FROM pg_locks WHERE locktype = $1 AND NOT granted`, [type]);
    if (rows.length) return rows[0].pid;
    await sleep(25);
  }
  throw new Error('nothing waits for the lock');
}

test('20 first requests on an empty database all succeed, and each statement runs once', live, () =>
  withDatabase(async ({ admin, start }) => {
    const app = start();
    await Promise.all(Array.from({ length: 20 }, () => app.migrate[SETUP]()));
    const created = app.statements.filter((text) => text.startsWith('CREATE'));
    assert.equal(new Set(created).size, created.length);
    assert.ok((await tables(admin)).includes(FIRST_TABLE));
  }));

test('several processes that start together all succeed, on an empty and on a finished schema', live, () =>
  withDatabase(async ({ admin, start }) => {
    for (let round = 0; round < 5; round += 1) {
      const apps = Array.from({ length: 6 }, start);
      await Promise.all(apps.map((app) => app.migrate[SETUP]()));
    }
    assert.ok((await tables(admin)).includes(FIRST_TABLE));
  }));

test('a second process waits for the lock and then finds the schema', live, () =>
  withDatabase(async ({ admin, start }) => {
    await start().migrate[SETUP]();
    const before = await tables(admin);
    await admin.query('BEGIN');
    await admin.query('SELECT pg_advisory_xact_lock($1)', [SETUP_LOCK]);
    const second = start();
    let done = false;
    const setup = second.migrate[SETUP]().then(() => { done = true; });
    await waitForLockWaiter(admin);
    assert.equal(done, false);
    assert.equal(second.statements.some((text) => text.startsWith('CREATE')), false);
    await admin.query('COMMIT');
    await setup;
    assert.deepEqual(await tables(admin), before);
  }));

test('a setup that fails is completed by the next request', live, () =>
  withDatabase(async ({ admin, start }) => {
    const app = start();
    // A view in the place of the first table: its index cannot be made.
    await admin.query(`CREATE VIEW ${FIRST_TABLE} AS SELECT 1 AS id`);
    await assert.rejects(app.migrate[SETUP]());
    await admin.query(`DROP VIEW ${FIRST_TABLE}`);
    await app.migrate[SETUP]();
    assert.ok((await tables(admin)).includes(FIRST_TABLE));
  }));

test('a setup beside a delete that locks two tables never deadlocks with it, in either order', live, () =>
  withDatabase(async ({ admin, start }) => {
    await start().migrate[SETUP]();
    for (const [first, second] of [PAIR, PAIR.toReversed()]) {
      await admin.query(`BEGIN; SET LOCAL lock_timeout = '3s'; LOCK ${first} IN ROW EXCLUSIVE MODE`);
      const setup = start().migrate[SETUP]();
      await waitForLockWaiter(admin, 'relation');
      await admin.query(`LOCK ${second} IN ROW EXCLUSIVE MODE`);
      await admin.query('COMMIT');
      await setup;
    }
  }));

test('a connection lost during the setup fails that request only', live, () =>
  withDatabase(async ({ admin, start }) => {
    const app = start();
    await admin.query('BEGIN');
    await admin.query('SELECT pg_advisory_xact_lock($1)', [SETUP_LOCK]);
    const setup = assert.rejects(app.migrate[SETUP]());
    await admin.query('SELECT pg_terminate_backend($1)', [await waitForLockWaiter(admin)]);
    await setup;
    await admin.query('COMMIT');
    await app.migrate[SETUP]();
    assert.ok((await tables(admin)).includes(FIRST_TABLE));
  }));

test('a connection lost between two statements is an error for its caller, not an uncaught one', live, () =>
  withDatabase(async ({ admin, start }) => {
    const { client } = start();
    await assert.rejects(client.withLock(SETUP_LOCK, async (query) => {
      const { rows } = await query('SELECT pg_backend_pid() AS pid');
      await admin.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
      await sleep(200);
      await query('SELECT 1');
    }));
    assert.equal((await client.query('SELECT 1 AS one')).rows[0].one, 1);
  }));

test('the setup makes the sign-out table, and completes one from an older version', live, () =>
  withDatabase(async ({ admin, start }) => {
    await admin.query(`CREATE TABLE oidc_logout_events (issuer text NOT NULL, jti text NOT NULL,
      session_id text NOT NULL, subject text NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (issuer, jti))`);
    await admin.query(`INSERT INTO oidc_logout_events VALUES ('issuer', 'jti', 'sid', 'actor')`);
    await start().migrate[SETUP]();
    const { rows } = await admin.query('SELECT jti, issued_at FROM oidc_logout_events');
    assert.deepEqual(rows, [{ jti: 'jti', issued_at: null }]);
  }));

test('the setup of a finished schema does not wait for a reader, such as a running backup', live, () =>
  withDatabase(async ({ admin, start }) => {
    await start().migrate[SETUP]();
    await admin.query('BEGIN');
    await admin.query(`LOCK ${(await tables(admin)).join(', ')} IN ACCESS SHARE MODE`);
    const setup = start().migrate[SETUP]().then(() => 'finished');
    const first = await Promise.race([setup, sleep(3000, 'still waiting')]);
    await admin.query('COMMIT');
    await setup;
    assert.equal(first, 'finished');
  }));
