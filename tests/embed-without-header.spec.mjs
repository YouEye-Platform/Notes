// The embeds (widgets, cards, timeline entries, notifications, settings: `/embed/…`) carry none of the app's
// header: the dashboard shows several of them on one page, and each header loads overlay frames of its own (the
// drawer, All apps, the bell's list, the account menu). The app's pages keep it.
//
// Two checks. The layouts: every embed page is outside the app pages' group, and no layout above an embed renders
// the header or the phone's bar. The server's HTML, with a build: set APP_STANDALONE_DIR to a folder holding the
// build's server.js (`pnpm build` makes `.next/standalone`, which is used when present; the release's
// standalone.tar unpacked is the same); without one that check is skipped and says so. An app with a database
// (`database:` in its manifest) needs one for its pages: set APP_DATABASE_URL to an empty PostgreSQL database (the
// app makes its tables), or the check is skipped and says so.
//
// Run: node --test tests/embed-without-header.spec.mjs

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";

const root = process.env.APP_ROOT || join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const manifest = read("youeye-app.yaml");
const appId = /^id:\s*(\S+)/m.exec(manifest)[1];
// Every surface the manifest declares, as the dashboard opens it.
const embeds = [...manifest.matchAll(/^\s+embed:\s*(\/embed\/\S+)/gm)].map((match) => match[1]);

/** Every file named `name` under `dir`, as a path from the repository's root. */
function files(dir, name) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(`${dir}/${entry.name}`, name) : entry.name === name ? [`${dir}/${entry.name}`] : []);
}

// What renders the app's header or the phone's bar (each app names its header after itself).
const CHROME = /\b(?:[A-Z]\w*Header|PhoneBar|AppDrawer|NotificationBell|UserMenu|YouEyeButton)\b/;

test("the manifest's embeds are found", () => {
  assert.ok(embeds.length >= 2, `embeds in youeye-app.yaml: ${embeds.join(", ")}`);
});

test("no layout above an embed renders the header, and the app's pages keep it in their group", () => {
  const embedLayouts = ["src/app/layout.tsx", ...files("src/app/embed", "layout.tsx")];
  for (const layout of embedLayouts) {
    assert.doesNotMatch(read(layout), CHROME, `${layout} is above the embeds and must not render the header`);
  }
  assert.match(read("src/app/(app)/layout.tsx"), CHROME, "the app's pages render the header");
  const pages = files("src/app", "page.tsx").filter((page) => !page.startsWith("src/app/embed/") && !page.startsWith("src/app/api/"));
  assert.ok(pages.length > 0);
  for (const page of pages) {
    assert.ok(page.startsWith("src/app/(app)/"), `${page} is a page of the app: it belongs in src/app/(app)/, under the header`);
  }
});

// The server's HTML, from a build.
const standalone = process.env.APP_STANDALONE_DIR || [join(root, ".next/standalone")].find((dir) => existsSync(join(dir, "server.js")));
const needsDatabase = /^database:/m.test(manifest);
const skip = !(standalone && existsSync(join(standalone, "server.js")))
  ? "no build: set APP_STANDALONE_DIR to a folder with the build's server.js, or run pnpm build first"
  : needsDatabase && !process.env.APP_DATABASE_URL
    ? "the app's pages need its database: set APP_DATABASE_URL to an empty PostgreSQL database"
    : false;

/** A stand-in for YouEye: YouEye ID says the session is live, and the header config names a dashboard. */
function standIn() {
  const server = createServer((request, response) => {
    if (request.url.startsWith("/identity/session/check")) {
      response.writeHead(204).end();
      return;
    }
    if (request.url.startsWith("/header/config")) {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        ui_base_url: "https://box.example",
        user: { id: "person", name: "Ada Lovelace", username: "ada", email: "ada@box.example", is_admin: true },
        notifications: { unread_count: 3 },
        navigation: { apps: [] },
      }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" }).end("{}");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function startApp(standIn) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const base = `http://127.0.0.1:${standIn.address().port}`;
  const env = {
    PATH: process.env.PATH,
    NODE_ENV: "production",
    PORT: String(port),
    HOSTNAME: "127.0.0.1",
    JWT_SECRET: "embed-test-secret-".padEnd(48, "x"),
    IDENTITY_INTERNAL_URL: base,
    IDENTITY_URL: base,
    IDENTITY_CLIENT_ID: `youeye-app-${appId}`,
    IDENTITY_CLIENT_SECRET: "embed-test",
    YOUEYE_API_URL: base,
    YOUEYE_APP_ID: appId,
    ...(process.env.APP_DATABASE_URL ? { DATABASE_URL: process.env.APP_DATABASE_URL } : {}),
    APP_EXTERNAL_URL: `http://127.0.0.1:${port}`,
    NEXT_PUBLIC_APP_URL: `http://127.0.0.1:${port}`,
  };
  const child = spawn(process.execPath, ["server.js"], { cwd: standalone, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`the app's server stopped:\n${output}`);
    try {
      await fetch(`http://127.0.0.1:${port}/api/health`);
      break;
    } catch {
      if (Date.now() > deadline) throw new Error(`the app's server did not answer in 30 s:\n${output}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  return { child, port, secret: env.JWT_SECRET };
}

async function sessionCookie(secret) {
  const require = createRequire(join(root, "package.json"));
  const { SignJWT } = await import(pathToFileURL(require.resolve("jose")).href);
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({
    userId: "person", identitySessionId: "sid", username: "ada", name: "Ada Lovelace", email: "ada@box.example",
    isAdmin: true, groups: [],
  }).setProtectedHeader({ alg: "HS256" }).setIssuedAt(now).setExpirationTime(now + 600).sign(new TextEncoder().encode(secret));
  return `ye-${appId.replace(/^ye-/, "")}-session=${token}`;
}

// As elements (the embed layout's own stylesheet names the classes too, to hide a fork's header).
const HEADER = /class="[^"]*\bye-mobile-top-header\b/;
const PHONE_BAR = /class="[^"]*\bye-mobile-shell-only\b/;
const OVERLAY_FRAME = /<iframe[^>]*\/embed\/(?:drawer|launcher|notifications|account)\b/;

test("the server sends the embeds without the header and its overlays, and the app's home with it", { skip }, async (t) => {
  const yeStandIn = await standIn();
  const app = await startApp(yeStandIn);
  t.after(() => {
    app.child.kill();
    yeStandIn.close();
  });
  const cookie = await sessionCookie(app.secret);
  const get = async (path) => {
    const response = await fetch(`http://127.0.0.1:${app.port}${path}`, { headers: { cookie }, redirect: "manual" });
    return { status: response.status, html: await response.text() };
  };

  // What the server said, for a failure's message.
  const said = (page) => `${page.status}: ${page.html.replace(/\s+/g, " ").slice(0, 400)}`;
  const home = await get("/");
  assert.equal(home.status, 200, `the home page opens with the session (${said(home)})`);
  assert.match(home.html, HEADER, `the home page holds the header (${said(home)})`);

  for (const path of embeds) {
    const page = await get(path);
    assert.equal(page.status, 200, `${path} opens (${said(page)})`);
    assert.doesNotMatch(page.html, HEADER, `${path} holds no header`);
    assert.doesNotMatch(page.html, PHONE_BAR, `${path} holds no phone bar`);
    assert.doesNotMatch(page.html, OVERLAY_FRAME, `${path} holds no overlay frame`);
  }
});
