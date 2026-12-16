import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

const root = process.env.APP_ROOT || join(import.meta.dirname, "..");

function read(path) {
  return readFileSync(join(root, path), "utf8");
}

function firstExisting(paths) {
  const found = paths.find((candidate) => existsSync(join(root, candidate)));
  assert.ok(found, `Missing expected source file from candidates: ${paths.join(", ")}`);
  return read(found);
}

function userMenuSource() {
  return firstExisting([
    "src/components/layout/user-menu.tsx",
    "src/lib/components/layout/user-menu.tsx",
  ]);
}

function headerSource() {
  return firstExisting([
    "src/lib/components/layout/app-header.tsx",
    "src/components/layout/wiki-header.tsx",
    "src/components/layout/cinema-header.tsx",
    "src/components/layout/weather-header.tsx",
    "src/components/layout/translate-header.tsx",
  ]);
}

function layoutSource(name) {
  return firstExisting([
    `src/components/layout/${name}`,
    `src/lib/components/layout/${name}`,
  ]);
}

test("native account menu button shows the platform avatar URL with initials under it", () => {
  const menu = userMenuSource();

  assert.match(menu, /avatarUrl\?: string \| null/);
  assert.match(menu, /<img src=\{avatarUrl\}/);
  assert.match(menu, /onError=\{\(\) => setFailedImage\(avatarUrl\)\}/);
  assert.match(menu, /initialsOf\(username\)/);
});

test("native mobile shell renders YouEye's floating phone bar and its one button with sheet embeds", () => {
  const header = headerSource();
  const bar = layoutSource("phone-bar.tsx");
  const button = layoutSource("youeye-button.tsx");
  const links = layoutSource("youeye-links.ts");
  const parts = layoutSource("tab-parts.tsx");
  const globals = read("src/app/globals.css");

  assert.match(header, /<PhoneBar/);
  assert.match(header, /ye-mobile-top-actions/);
  assert.doesNotMatch(header, /MobileAccountSheet|ye-mobile-shell-spacer/);
  assert.match(parts, /ye-mobile-shell-only ye-shell fixed inset-x-3\.5/);
  assert.match(bar, /className=\{FLOATING_BAR_CLASS\}/);
  assert.match(bar, /className=\{CORNER_BUTTON_CLASS\}/);
  assert.match(bar, /aria-current=\{active \? "page" : undefined\}/);
  assert.match(bar, /<YouEyeButton \{\.\.\.you\} \/>/);
  assert.match(links, /surface: "sheet"/);
  assert.ok(links.includes("/embed/${frame}"));
  assert.ok(links.includes("/embed/account?"));
  assert.match(links, /youeye:notifications/);
  assert.match(button, /initialCount/);
  assert.match(button, /src=\{accountSrc\}/);
  assert.match(button, /src=\{appsSrc\}/);
  // Room for the bar at the page's end; the bar is never in an embed (the embeds are outside the app pages' layout,
  // which renders it), so an embed gets none.
  assert.match(globals, /body:has\(\.ye-mobile-shell-only\) \{\n\s+padding-bottom: calc\(90px/);
  assert.doesNotMatch(read("src/app/layout.tsx"), /PhoneBar|Header\b/);
});

test("embed surfaces suppress the top-level mobile account shell", () => {
  const globals = read("src/app/globals.css");
  const embed = firstExisting([
    "src/lib/embed/index.tsx",
    "src/app/embed/layout.tsx",
  ]);

  assert.match(embed, /\.ye-mobile-shell-only \{ display: none !important; \}/);
  // Nothing sets an embed-mode class, and the spacer is gone: no rules that only look as if they work.
  assert.doesNotMatch(globals, /embed-mode|ye-mobile-shell-spacer/);
  assert.doesNotMatch(embed, /ye-mobile-shell-spacer/);
});

test("service worker uses Serwist instead of hand-rolled install precaching", () => {
  const sw = read("src/app/sw.ts");

  assert.ok(sw.includes("new Serwist("));
  assert.ok(sw.includes("precacheEntries: (self.__SW_MANIFEST ?? []).filter"));
  assert.ok(sw.includes("serwist.addEventListeners()"));
  assert.ok(sw.includes("cachePrefixes"));
  assert.ok(!sw.includes('self.addEventListener("install"'));
  assert.ok(!sw.includes("PRECACHE_ENTRIES.map"));
  assert.ok(!sw.includes("event.respondWith"));
});
