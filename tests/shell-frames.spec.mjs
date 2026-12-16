// One All apps: every page holds the desktop header's frames (the drawer and All apps, the bell's list, the account
// menu) and the phone's (YouEye's sheet, the app list's sheet) together, and the dashboard's frames all send the same
// messages. Each shell acts only on its own frame's: the drawer's "All apps" opens the header's All apps, never the
// phone's sheet too (that sheet is drawn on <body>, so it showed on a computer as well). And the header's frames load
// only where its buttons show.
//
// Run: node --test tests/shell-frames.spec.mjs

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const root = process.env.APP_ROOT || join(dirname(fileURLToPath(import.meta.url)), "..");
const layoutDir = ["src/lib/components/layout", "src/components/layout"].find((dir) => {
  try {
    readFileSync(join(root, dir, "youeye-links.ts"));
    return true;
  } catch {
    return false;
  }
});
const read = (file) => readFileSync(join(root, layoutDir, file), "utf8");
const links = await import(pathToFileURL(join(root, layoutDir, "youeye-links.ts")).href);

const origin = "https://box.example";
const close = { origin, data: { type: "youeye:close" } };
const allApps = { origin, data: { type: "youeye:overlay-command", command: "open-launcher" } };

test("the app list's sheet takes its own frame's messages while it is open", () => {
  assert.deepEqual(links.readSheetMessage(close, origin, true, true), { kind: "close" });
  assert.deepEqual(links.readSheetMessage(allApps, origin, true, true), { kind: "open-launcher" });
});

test("a message from another frame, or with the sheet closed, gives nothing", () => {
  // The header's drawer asking for All apps: the header's own, not the sheet's.
  assert.equal(links.readSheetMessage(allApps, origin, false, true), null);
  assert.equal(links.readSheetMessage(allApps, origin, false, false), null);
  // The sheet's own frame, but the sheet is closed (a frame left over, or one that answers late).
  assert.equal(links.readSheetMessage(allApps, origin, true, false), null);
  assert.equal(links.readSheetMessage(close, origin, true, false), null);
  // Another origin, or no dashboard known.
  assert.equal(links.readSheetMessage({ ...allApps, origin: "https://other.example" }, origin, true, true), null);
  assert.equal(links.readSheetMessage(allApps, "", true, true), null);
  for (const data of [null, "youeye:close", { type: "youeye:notifications", unread_count: 3 }, { type: "youeye:overlay-command" }]) {
    assert.equal(links.readSheetMessage({ origin, data }, origin, true, true), null);
  }
});

test("YouEye's button reads the app list's messages only from that sheet's frame, while it is open", () => {
  const button = read("youeye-button.tsx");
  assert.match(button, /const fromApps = !!appsFrameRef\.current && event\.source === appsFrameRef\.current\.contentWindow;/);
  assert.match(button, /readSheetMessage\(event, origin, fromApps, appsOpen\)/);
  assert.match(button, /<iframe\s+ref=\{appsFrameRef\}/);
});

test("the header's drawer, bell and account menu act only on their own frames", () => {
  const drawer = read("app-drawer.tsx");
  assert.match(drawer, /\[drawerFrame\.current, launcherFrame\.current\]\.some\(\(frame\) => !!frame && event\.source === frame\.contentWindow\)/);
  assert.match(drawer, /if \(!own\) return;/);
  assert.match(drawer, /kind="drawer"\s+frameRef=\{drawerFrame\}/);
  assert.match(drawer, /kind="launcher"\s+frameRef=\{launcherFrame\}/);
  const bell = read("notification-bell.tsx");
  assert.match(bell, /if \(!frame\.current \|\| event\.source !== frame\.current\.contentWindow\) return;/);
  assert.match(bell, /frameRef=\{frame\}/);
  // The account menu already reads its messages through readAccountMessage with its own frame.
  assert.match(read("user-menu.tsx"), /readAccountMessage\(event, origin, !!frameRef\.current && event\.source === frameRef\.current\.contentWindow\)/);
});

test("the header's frames load only while its buttons show, not on a phone's width or in the installed app", () => {
  assert.equal(links.PHONE_SHELL_MEDIA, "(max-width: 640px), (display-mode: standalone)");
  const css = readFileSync(join(root, "src/app/globals.css"), "utf8");
  assert.ok(css.includes(`@media ${links.PHONE_SHELL_MEDIA} {`), "the same query hides the header's buttons");
  const shown = read("header-shown.ts");
  assert.match(shown, /!window\.matchMedia\(PHONE_SHELL_MEDIA\)\.matches/);
  assert.match(shown, /\(\) => false,\n\s+\);/, "false on the server");
  const drawer = read("app-drawer.tsx");
  assert.match(drawer, /if \(!base \|\| !shown\) return;\n\s+setMode\(resolveMode\(\)\);\n\s+setPrewarm\(true\);/);
  assert.match(drawer, /if \(!base \|\| !mounted \|\| !shown\) return;/);
  // Ctrl+K and All apps still open where the button is hidden (the installed app): they take the page's mode.
  assert.match(drawer, /const openOverlay = useCallback\(\(kind: OverlayKind, search = false\) => \{\n\s+setMode\(resolveMode\(\)\);/);
  assert.match(drawer, /command === "open-launcher"\) \{\n\s+setMode\(resolveMode\(\)\);/);
  const bell = read("notification-bell.tsx");
  assert.match(bell, /if \(!base \|\| !shown\) return;\n\s+setMode\(resolveMode\(\)\);\n\s+setPrewarm\(true\);/);
  assert.match(bell, /if \(!base \|\| !mounted \|\| !shown\) return;/);
  assert.match(read("user-menu.tsx"), /if \(!base \|\| !headerShown\) return;\n\s+const idle/);
});
