// The phone bar and YouEye's button with every header config this app version meets. The Market serves
// one version of the app to boxes on older and newer YouEye releases alike: a 0.6.22 dashboard sends the
// header config without anything the redesign added, and its app list still has "All apps" (a launcher of
// its own); a 0.6.23 dashboard sends the same fields; a box whose header config did not answer sends
// nothing. The bar must keep its places and YouEye's button must lead somewhere on all of them.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const root = process.env.APP_ROOT || join(import.meta.dirname, "..");
const layoutDir = "src/lib/components/layout";
const headerFile = "src/lib/components/layout/app-header.tsx";
const appId = "ye-notes";
const links = await import(pathToFileURL(join(root, layoutDir, "youeye-links.ts")).href);

const read = (path) => readFileSync(join(root, path), "utf8");
const box = { protocol: "https:", hostname: "notes.box.example" };

// GET /api/v1/header/config as YouEye 0.6.22 and 0.6.23 answer it (the same fields on both), as an older
// box without its own address answers it, and a box that did not answer.
const fullConfig = {
  ui_base_url: "https://box.example",
  user: { id: "u1", name: "Ada Lovelace", username: "ada", email: "ada@box.example", is_admin: true, avatar_url: "https://box.example/avatar.png" },
  notifications: { unread_count: 3 },
  settings_url: "/settings",
  user_menu: {
    platform_items: [
      { key: "dashboard", label: "Dashboard", icon: "LayoutDashboard", url: "https://box.example" },
      { key: "timeline", label: "Timeline", icon: "Clock", url: "https://box.example/timeline" },
      { key: "notifications", label: "Notifications", icon: "Bell", url: "https://box.example/notifications" },
      { key: "settings", label: "Settings", icon: "Settings", url: "https://box.example/settings" },
    ],
    app_settings_url: `https://box.example/settings/apps/${appId}?tab=app-settings`,
    logout_url: "/api/auth/logout",
  },
};
const configs = {
  "YouEye 0.6.22": fullConfig,
  "YouEye 0.6.23": structuredClone(fullConfig),
  "an older box without its own address": {
    ui_base_url: "",
    user: { id: "u1", username: "ada", email: "ada@box.example", is_admin: false },
    notifications: { unread_count: 0 },
    user_menu: {
      platform_items: [
        { key: "dashboard", label: "Dashboard", icon: "LayoutDashboard", url: "/" },
        { key: "timeline", label: "Timeline", icon: "Clock", url: "/timeline" },
        { key: "settings", label: "Settings", icon: "Settings", url: "/settings" },
      ],
    },
  },
  "a box that did not answer": null,
};

for (const [name, config] of Object.entries(configs)) {
  test(`YouEye's button leads to Home, Timeline, Settings and the app list with the header config of ${name}`, () => {
    const base = links.dashboardBase(config?.ui_base_url, box);
    assert.equal(base, "https://box.example");
    assert.equal(links.dashboardOrigin(base), "https://box.example");
    assert.deepEqual(links.youEyeLinks(base, config?.user_menu?.platform_items), {
      home: "https://box.example",
      timeline: "https://box.example/timeline",
      settings: "https://box.example/settings",
    });
    const isAdmin = config?.user?.is_admin ?? false;
    assert.equal(
      links.sheetFrameSrc(base, "drawer", { mode: "dark", isAdmin }),
      `https://box.example/embed/drawer?surface=sheet&mode=dark${isAdmin ? "&admin=true" : ""}`,
    );
    assert.equal(
      links.sheetFrameSrc(base, "notifications", { mode: "light", isAdmin }),
      "https://box.example/embed/notifications?surface=sheet&mode=light",
    );
  });
}

test("with no dashboard to reach, YouEye's button shows its links as unavailable instead of broken", () => {
  const base = links.dashboardBase("", { protocol: "https:", hostname: "localhost" });
  assert.equal(base, "");
  assert.equal(links.dashboardBase(undefined, null), "");
  assert.deepEqual(links.youEyeLinks(base, [{ key: "settings", url: "/settings" }]), {
    home: undefined,
    timeline: undefined,
    settings: undefined,
  });
  assert.equal(links.sheetFrameSrc(base, "drawer", { mode: "light", isAdmin: true }), "");
});

test("the dashboard's address loses only trailing slashes; an absolute Settings link is kept as sent", () => {
  assert.equal(links.dashboardBase("https://box.example//", box), "https://box.example");
  assert.equal(links.youEyeLinks("https://box.example", [{ key: "settings", url: "https://other.example/s" }]).settings, "https://other.example/s");
  assert.equal(links.youEyeLinks("https://box.example", []).settings, "https://box.example/settings");
});

test("the sheet follows the messages of the 0.6.22 and the 0.6.23 app list", () => {
  assert.deepEqual(links.readSheetMessage({ type: "youeye:notifications", unread_count: 3 }), { kind: "unread", count: 3 });
  assert.deepEqual(links.readSheetMessage({ type: "youeye:close" }), { kind: "close" });
  // The 0.6.22 app list has "All apps", which asks its host for the launcher.
  assert.deepEqual(links.readSheetMessage({ type: "youeye:overlay-command", command: "open-launcher" }), { kind: "open-launcher" });
  assert.equal(
    links.sheetFrameSrc("https://box.example", "launcher", { mode: "light", isAdmin: true }),
    "https://box.example/embed/launcher?surface=sheet&mode=light",
  );
  for (const other of [null, "youeye:close", { type: "youeye:notifications", unread_count: "3" }, { type: "youeye:overlay-command" }]) {
    assert.equal(links.readSheetMessage(other), null);
  }
  const button = read(join(layoutDir, "youeye-button.tsx"));
  assert.match(button, /message\?\.kind === "open-launcher"/);
  assert.match(button, /setAppsFrame\("launcher"\)/);
  assert.match(button, /setAppsFrame\("drawer"\); setAppsOpen\(true\)/);
  assert.match(button, /src=\{embedSrc\(appsFrame\)\}/);
  assert.doesNotMatch(button, /\$\{base\}\/(timeline|settings)/, "links come from youeye-links.ts, with their fallbacks");
});

test("places written without an icon keep the corner button; places with icons make the floating bar", () => {
  const known = new Set(["sticky-note", "plus", "search"]);
  const resolve = (name) => (known.has(name) ? `icon:${name}` : null);
  // Places as apps wrote them before the floating bar: no icon, so no bar.
  const before = links.phonePlaces([{ label: "Notes", href: "/" }, { label: "Shared", href: "/shared" }], resolve);
  assert.deepEqual(before, []);
  assert.equal(links.phoneShellKind(before), "corner");
  assert.equal(links.phoneShellKind(links.phonePlaces(undefined, resolve)), "corner");
  const after = links.phonePlaces(
    [
      { label: "Notes", href: "/", icon: "sticky-note" },
      { label: "New", href: "/new", icon: "plus", primary: true },
      { label: "Unknown", href: "/x", icon: "no-such-icon" },
    ],
    resolve,
  );
  assert.deepEqual(after, [
    { label: "Notes", href: "/", primary: undefined, icon: "icon:sticky-note" },
    { label: "New", href: "/new", primary: true, icon: "icon:plus" },
  ]);
  assert.equal(links.phoneShellKind(after), "bar");
  assert.equal(links.phoneShellKind([after[0]]), "corner");
});

test("this app's header hands the header config to the phone bar and puts the app's places with icons in the bar (none today: YouEye's button in the corner)", () => {
  const header = read(headerFile);
  assert.match(header, /<PhoneBar/);
  assert.match(header, /uiBaseUrl=\{uiBaseUrl\}/);
  assert.match(header, /platformItems=\{platformItems\}/);
  assert.match(header, /appSettingsUrl=\{appSettingsUrl\}/);
  assert.match(header, /initialCount=\{unreadCount\}/);
  assert.match(header, /avatarUrl=\{headerConfig\?\.user\?\.avatar_url\}/);
  assert.match(header, /const places = phonePlaces\(navItems,/);
  assert.match(header, /places=\{places\}/);
  const layout = read("src/app/layout.tsx");
  assert.doesNotMatch(layout, /navItems=\{\[\s*\{/, "no places with icons today, so YouEye's button stands in the corner");
});

test("the phone bar stays off the app's embeds, so a widget or card gets no room for it at its end", () => {
  for (const path of ["/embed/widget/recent", "/embed/timeline/item", "/embed/settings", "/embed"]) {
    assert.equal(links.phoneBarShown(path), false, path);
  }
  for (const path of ["/", "/settings", "/embedded-notes", "/notes/embed/x", null, undefined]) {
    assert.equal(links.phoneBarShown(path), true, String(path));
  }
});
