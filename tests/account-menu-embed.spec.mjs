// The account menu at the top right and the phone sheet's body are the dashboard's own (`/embed/account`),
// in frames: this file checks that the header loads them with the right surface and app, that a message
// from anywhere but the menu's own frame on the dashboard's origin is ignored, and that the menu's sign out
// runs this app's own logout. The same file is in every native app and in Canvas.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const root = process.env.APP_ROOT || join(import.meta.dirname, "..");
const layoutDir = ["src/components/layout", "src/lib/components/layout"].find((dir) => existsSync(join(root, dir, "youeye-links.ts")));
assert.ok(layoutDir, "youeye-links.ts is in the app's layout folder");
const links = await import(pathToFileURL(join(root, layoutDir, "youeye-links.ts")).href);

const read = (path) => readFileSync(join(root, path), "utf8");
const headerFile = [
  "src/lib/components/layout/app-header.tsx",
  "src/components/layout/app-header.tsx",
  "src/components/layout/wiki-header.tsx",
  "src/components/layout/cinema-header.tsx",
  "src/components/layout/weather-header.tsx",
  "src/components/layout/translate-header.tsx",
].find((path) => existsSync(join(root, path)));

const dashboard = "https://box.example";

// The page's first script while the look is System (the string generateSystemThemeScript returns).
const themeScript = read("src/lib/theme/index.ts").match(/return `(\(function\(\)\{[\s\S]*?\}\)\(\))`;/)[1];

test("the menu's frame is the dashboard's /embed/account, with the surface, the look and this app", () => {
  assert.equal(
    links.accountFrameSrc(dashboard, "panel", { mode: "dark", appId: "ye-notes" }),
    "https://box.example/embed/account?surface=panel&mode=dark&app=notes",
  );
  assert.equal(
    links.accountFrameSrc(dashboard, "sheet", { mode: "light", appId: "wiki" }),
    "https://box.example/embed/account?surface=sheet&mode=light&app=wiki",
  );
  assert.equal(links.accountFrameSrc(dashboard, "panel", { mode: "light", appId: "" }), "https://box.example/embed/account?surface=panel&mode=light");
  assert.equal(links.accountFrameSrc("", "panel", { mode: "light", appId: "notes" }), "", "no dashboard, no frame");
});

test("the header's menu loads the panel and YouEye's button loads the sheet, both for this app", () => {
  const menu = read(join(layoutDir, "user-menu.tsx"));
  const button = read(join(layoutDir, "youeye-button.tsx"));
  const header = read(headerFile);

  assert.match(menu, /accountFrameSrc\(base, "panel", \{ mode: frameMode, appId \}\)/);
  assert.match(menu, /sandbox=\{SANDBOX\}/);
  assert.match(menu, /requestIdleCallback/, "preloaded after the first paint");
  assert.match(button, /accountFrameSrc\(base, "sheet", \{ mode: sheetMode, appId \}\)/);
  assert.match(button, /height: unavailable \? 0 : \(height \?\? FIRST_HEIGHT\)/, "the sheet is as tall as the frame says");
  assert.match(header, /<UserMenu[\s\S]*?appId=\{menuAppId\}/);
  assert.match(header, /<PhoneBar[\s\S]*?appId=\{menuAppId\}/);
  assert.match(header, /const menuAppId = (self|selfApp)\?\.id \?\? /);

  // What the frame replaced is gone: the app's own menu items, its look switch and its notification frame.
  assert.doesNotMatch(menu, /DropdownMenu|platformItems|appItems|\/api\/theme/);
  assert.doesNotMatch(button, /embed\/notifications|platformItems|role="radiogroup"|\/api\/theme/);
  assert.doesNotMatch(header, /platformItems|appSettingsUrl|mergedAppItems/);
  assert.equal(existsSync(join(root, "src/app/api/theme/route.ts")), false, "the menu saves the look itself");
});

test("the menu shows only once the dashboard's menu answers, else this app's own short menu", () => {
  const menu = read(join(layoutDir, "user-menu.tsx"));
  const button = read(join(layoutDir, "youeye-button.tsx"));
  const fallback = read(join(layoutDir, "account-fallback.tsx"));

  // Shown on the menu's ready message, never on the frame's load (an old dashboard or a sign-in page loads too).
  assert.doesNotMatch(menu, /onLoad=/);
  assert.match(menu, /if \(message\.kind === "ready"\) \{\s*setReadyId\(frameId\);/);
  assert.match(menu, /const ready = !!frameId && readyId === frameId;/);
  // The short menu keeps its open (a late answer never replaces it under the pointer); the next open gets a fresh frame.
  assert.match(menu, /const shown = open && ready && !gaveUp;\s*const unavailable = open && gaveUp;/);
  assert.match(menu, /setWaitedOut\(opened\);\s*setAttempt\(\(count\) => count \+ 1\);/);
  assert.match(menu, /key=\{frameId\}/);
  assert.match(menu, /const frameId = src \? `\$\{src\}#\$\{attempt\}` : "";/);
  assert.match(button, /const unavailable = open && waitedOut === opened;\s*const frameShown = height !== null && !unavailable;/);
  // While it waits nothing is drawn: a click or the focus elsewhere ends the wait.
  assert.match(menu, /if \(!waiting\) return;/);
  assert.match(menu, /document\.addEventListener\("pointerdown", away, true\);\s*document\.addEventListener\("focusin", away, true\);/);
  assert.match(menu, /if \(!triggerRef\.current\?\.contains\(event\.target as Node\)\) setOpen\(false\);/);
  assert.match(menu, /kind: "account", open: shown \}/, "the frame is told it is open only while it shows");
  assert.match(menu, /if \(shown\) frameRef\.current\?\.focus/);
  // Closed (or not answering), the frame takes no clicks, no Tab and no screen reader, and its words do nothing.
  assert.match(menu, /aria-hidden=\{!shown\}\s*inert=\{!shown\}\s*tabIndex=\{shown \? 0 : -1\}/);
  assert.match(menu, /visibility: shown \? "visible" : "hidden"/);
  assert.match(menu, /if \(!shown\) return;\s*if \(message\.kind === "close"\) close\(\);/);
  assert.match(button, /if \(!open \|\| unavailable\) return;\s*if \(account\.kind === "close"\) setOpen\(false\);/);
  // No answer in time: the short menu, in the panel and in the sheet.
  for (const [name, src] of [["user-menu", menu], ["youeye-button", button]]) {
    assert.match(src, /const ANSWER_WAIT_MS = 4000;/, name);
    assert.match(src, /window\.setTimeout\(\(\) => \{?\s*setWaitedOut\(opened\)/, name);
  }
  assert.match(menu, /\{unavailable && <AccountFallback base=\{base\} at=\{fallbackAt\} onClose=\{close\} \/>\}/);
  assert.match(button, /\{\(!accountSrc \|\| unavailable\) && <AccountFallback base=\{base\} \/>\}/);
  assert.match(fallback, /t\("accountUnavailable"\)/);
  assert.match(fallback, /<a href=\{base\}/);
  assert.match(fallback, /onClick=\{\(\) => void signOutOfApp\(\)\}/);
  assert.match(fallback, /t\("signOut"\)/);
  assert.match(fallback, /t\("home"\)/);
});

test("a message from another origin, or from another frame on the dashboard's origin, is ignored", () => {
  const signOut = { type: "youeye:account-sign-out" };
  assert.deepEqual(links.readAccountMessage({ origin: dashboard, data: signOut }, dashboard, true), { kind: "sign-out" });
  assert.equal(links.readAccountMessage({ origin: "https://evil.example", data: signOut }, dashboard, true), null);
  assert.equal(links.readAccountMessage({ origin: "https://notes.box.example", data: signOut }, dashboard, true), null);
  assert.equal(links.readAccountMessage({ origin: dashboard, data: signOut }, dashboard, false), null, "not the menu's frame");
  assert.equal(links.readAccountMessage({ origin: "", data: signOut }, "", true), null, "no dashboard");

  const from = (data) => links.readAccountMessage({ origin: dashboard, data }, dashboard, true);
  assert.deepEqual(from({ type: "youeye:account-ready" }), { kind: "ready" });
  assert.deepEqual(from({ type: "youeye:account-close" }), { kind: "close" });
  assert.deepEqual(from({ type: "youeye:account-open-apps" }), { kind: "open-apps" });
  assert.deepEqual(from({ type: "youeye:account-theme", mode: "system" }), { kind: "theme", mode: "system" });
  assert.deepEqual(from({ type: "youeye:resize", height: 420.2 }), { kind: "resize", height: 421 });
  assert.deepEqual(from({ type: "youeye:notifications", unread_count: 4 }), { kind: "unread", count: 4 });
  for (const bad of [null, "youeye:account-close", { type: "youeye:account-theme", mode: "pink" }, { type: "youeye:resize", height: -1 },
    { type: "youeye:resize", height: "9" }, { type: "youeye:notifications", unread_count: Infinity }, { type: "other" }]) {
    assert.equal(from(bad), null, JSON.stringify(bad));
  }

  // Both the menu and the button check the frame: event.source is the frame they made.
  const menu = read(join(layoutDir, "user-menu.tsx"));
  const button = read(join(layoutDir, "youeye-button.tsx"));
  assert.match(menu, /readAccountMessage\(event, origin, !!frameRef\.current && event\.source === frameRef\.current\.contentWindow\)/);
  assert.match(button, /event\.source === accountFrame\.current\.contentWindow/);
  assert.match(menu, /postMessage\(message, origin\)/, "the anchor goes only to the dashboard");
});

test("the menu's sign out calls this app's logout and goes where it says", async () => {
  const calls = [];
  const location = { href: "/" };
  const saved = { fetch: globalThis.fetch, window: globalThis.window };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init?.method });
    return { json: async () => ({ redirect: "https://box.example/login" }) };
  };
  globalThis.window = { location };
  try {
    await links.signOutOfApp();
    assert.deepEqual(calls, [{ url: "/api/auth/logout", method: "POST" }]);
    assert.equal(location.href, "https://box.example/login");

    globalThis.fetch = async () => { throw new Error("offline"); };
    await links.signOutOfApp();
    assert.equal(location.href, "/api/auth/sso", "a failed logout still leaves through sign-in");
  } finally {
    globalThis.fetch = saved.fetch;
    globalThis.window = saved.window;
  }

  for (const file of ["user-menu.tsx", "youeye-button.tsx"]) {
    assert.match(read(join(layoutDir, file)), /kind === "sign-out"\) void signOutOfApp\(\)/, file);
  }
});

test("the look the menu chose is put on at once, following the device for System", () => {
  assert.equal(links.themeClassFor("dark", false), "dark");
  assert.equal(links.themeClassFor("light", true), "light");
  assert.equal(links.themeClassFor("system", true), "dark");
  assert.equal(links.themeClassFor("system", false), "light");

  const classes = new Set(["light", "font-sans"]);
  const saved = { document: globalThis.document, window: globalThis.window };
  globalThis.document = { documentElement: { classList: { add: (c) => classes.add(c), remove: (...cs) => cs.forEach((c) => classes.delete(c)) } } };
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  try {
    links.applyThemeMode("system");
    assert.deepEqual([...classes].sort(), ["dark", "font-sans"]);

    // System keeps following the device; Light stops it.
    const query = { matches: false, listeners: new Set(), addEventListener: (_, f) => query.listeners.add(f), removeEventListener: (_, f) => query.listeners.delete(f) };
    globalThis.window = { matchMedia: () => query };
    links.applyThemeMode("system");
    assert.deepEqual([...classes].sort(), ["font-sans", "light"]);
    query.matches = true;
    query.listeners.forEach((f) => f());
    assert.deepEqual([...classes].sort(), ["dark", "font-sans"]);
    links.applyThemeMode("light");
    assert.equal(query.listeners.size, 0, "Light stops following the device");
    query.matches = false;
    query.listeners.forEach((f) => f());
    assert.deepEqual([...classes].sort(), ["font-sans", "light"]);

    // The page opened in System: its first script follows the device; Dark from the menu stops that one too.
    const boot = { matches: false, listeners: new Set(), addEventListener: (_, f) => boot.listeners.add(f), removeEventListener: (_, f) => boot.listeners.delete(f) };
    globalThis.window = { matchMedia: () => boot };
    globalThis.document.documentElement.classList.remove("dark", "light");
    new Function("window", "document", themeScript)(globalThis.window, globalThis.document);
    assert.equal(boot.listeners.size, 1);
    assert.ok(classes.has("font-sans"), "the first script keeps the page's other classes");
    links.applyThemeMode("dark");
    assert.equal(boot.listeners.size, 0, "Dark stops the first script's follower");
    boot.matches = false;
    assert.deepEqual([...classes].sort(), ["dark", "font-sans"]);
  } finally {
    globalThis.document = saved.document;
    globalThis.window = saved.window;
  }
});
