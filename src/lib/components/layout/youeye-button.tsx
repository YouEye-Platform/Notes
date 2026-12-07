"use client";

/**
 * YouEye's one button on a phone, as on the dashboard: your picture, with a dot when something waits. It
 * stands for the desktop header's Home, Apps, bell and account menu together, and opens YouEye's sheet:
 * who you are; Home, Apps, Timeline and Settings; your notifications (the dashboard's own list); this
 * app's settings; appearance; sign out. Apps opens the dashboard's app list (`/embed/drawer?surface=sheet`)
 * in a full-height sheet; an older dashboard's list asks for its launcher ("All apps"), which opens in
 * the same sheet. Where each link leads, with its fallbacks, is in `youeye-links.ts`.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Bell, ChevronRight, Clock, Home, LayoutGrid, LogOut, Monitor, Moon, Settings, Shield, Sliders, Sun } from "lucide-react";
import type { ElementType } from "react";
import { BottomSheet } from "./bottom-sheet";
import { SLOT_CLASS } from "./tab-parts";
import { dashboardBase, dashboardOrigin, readSheetMessage, sheetFrameSrc, youEyeLinks } from "./youeye-links";

export interface YouEyeButtonProps {
  username: string;
  email: string;
  isAdmin: boolean;
  avatarUrl?: string | null;
  initialCount: number;
  uiBaseUrl?: string;
  /** The header config's account links; Settings is used here. */
  platformItems?: { key: string; url: string }[];
  /** This app's own settings in YouEye Settings (header config `user_menu.app_settings_url`). */
  appSettingsUrl?: string;
}

type ThemeMode = "light" | "dark" | "system";

const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation";

/** The dashboard's address: the header config's `ui_base_url`, else this app's host without its subdomain. */
export function usePlatformBase(uiBaseUrl?: string) {
  const configured = dashboardBase(uiBaseUrl);
  const [base, setBase] = useState(configured);
  useEffect(() => {
    setBase(dashboardBase(uiBaseUrl, window.location));
  }, [uiBaseUrl]);
  return base;
}

function initials(name: string) {
  return (
    (name || "?")
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "YE"
  );
}

function resolveMode(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function Avatar({ url, fallback, className }: { url?: string | null; fallback: string; className: string }) {
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold ${className}`}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        fallback
      )}
    </span>
  );
}

const rowClass =
  "flex min-h-12 w-full items-center gap-3 px-3.5 text-[15px] transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring";

export function YouEyeButton({
  username,
  email,
  isAdmin,
  avatarUrl,
  initialCount,
  uiBaseUrl,
  platformItems,
  appSettingsUrl,
}: YouEyeButtonProps) {
  const t = useTranslations("shell");

  const [open, setOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [appsFrame, setAppsFrame] = useState<"drawer" | "launcher">("drawer");
  const [mode, setMode] = useState<"light" | "dark">("light");
  const [themeMode, setThemeMode] = useState<ThemeMode>("system");
  const [count, setCount] = useState(initialCount);

  const base = usePlatformBase(uiBaseUrl);
  const origin = useMemo(() => dashboardOrigin(base), [base]);

  useEffect(() => setCount(initialCount), [initialCount]);

  useEffect(() => {
    const html = document.documentElement;
    if (html.classList.contains("light")) setThemeMode("light");
    else if (html.classList.contains("dark")) setThemeMode("dark");
    else setThemeMode("system");
  }, []);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (origin && event.origin !== origin) return;
      const message = readSheetMessage(event.data);
      if (message?.kind === "unread") setCount(message.count);
      if (message?.kind === "close") setAppsOpen(false);
      if (message?.kind === "open-launcher") {
        setOpen(false);
        setAppsFrame("launcher");
        setAppsOpen(true);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin]);

  const applyTheme = useCallback((next: ThemeMode) => {
    setThemeMode(next);
    const html = document.documentElement;
    html.classList.remove("dark", "light");
    if (next === "dark") html.classList.add("dark");
    else if (next === "light") html.classList.add("light");
    else if (window.matchMedia("(prefers-color-scheme: dark)").matches) html.classList.add("dark");
    else html.classList.add("light");
    setMode(resolveMode());
    fetch("/api/theme", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: next }),
    }).catch(() => {});
  }, []);

  async function handleLogout() {
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      const data = await res.json();
      window.location.href = data.redirect || "/api/auth/sso";
    } catch {
      window.location.href = "/api/auth/sso";
    }
  }

  const fallback = initials(username);
  const links = youEyeLinks(base, platformItems);
  const embedSrc = (frame: "notifications" | "drawer" | "launcher") => sheetFrameSrc(base, frame, { mode, isAdmin });

  const themes: { m: ThemeMode; Icon: ElementType; label: string }[] = [
    { m: "light", Icon: Sun, label: t("themeLight") },
    { m: "dark", Icon: Moon, label: t("themeDark") },
    { m: "system", Icon: Monitor, label: t("themeSystem") },
  ];

  const quick: { key: string; href?: string; label: string; Icon: ElementType }[] = [
    { key: "home", href: links.home, label: t("home"), Icon: Home },
    { key: "apps", label: t("apps"), Icon: LayoutGrid },
    { key: "timeline", href: links.timeline, label: t("timeline"), Icon: Clock },
    { key: "settings", href: links.settings, label: t("settings"), Icon: Settings },
  ];
  const tile = "flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl bg-muted/70 px-1 text-[13px] font-medium transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setMode(resolveMode());
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={count > 0 ? t("youWithUnread", { count }) : t("you")}
        title={t("you")}
        className={SLOT_CLASS}
      >
        <span className="relative grid size-12 place-items-center rounded-full">
          <Avatar
            url={avatarUrl}
            fallback={fallback}
            className="size-[34px] bg-[#f9ece6] text-[12px] text-[#955039] ring-2 ring-background shadow-[0_0_0_3px_var(--border)] dark:bg-[#43312a] dark:text-[#efb69e]"
          />
          {count > 0 && <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-[11px] rounded-full bg-destructive ring-2 ring-background" />}
        </span>
      </button>

      <BottomSheet open={open} onClose={() => setOpen(false)} title={t("you")} closeLabel={t("close")}>
        <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-3">
          <Avatar url={avatarUrl} fallback={fallback} className="size-11 bg-muted text-sm text-foreground" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 truncate text-[15px] font-semibold leading-snug">
              <span className="truncate">{username}</span>
              {isAdmin && <Shield className="size-3.5 shrink-0 text-primary" aria-label={t("admin")} />}
            </p>
            <p className="truncate text-[13px] text-muted-foreground">{email}</p>
          </div>
        </div>

        <nav aria-label={t("navLabel")} className="mt-3 grid grid-cols-4 gap-2">
          {quick.map(({ key, href, label, Icon }) => {
            const inner = (<><Icon className="size-[22px]" /><span className="max-w-full truncate">{label}</span></>);
            if (key === "apps") {
              return (
                <button key={key} type="button" onClick={() => { setOpen(false); setAppsFrame("drawer"); setAppsOpen(true); }} aria-haspopup="dialog" className={tile}>{inner}</button>
              );
            }
            return href ? (
              <a key={key} href={href} className={tile}>{inner}</a>
            ) : (
              <span key={key} aria-disabled="true" className={`${tile} opacity-50`}>{inner}</span>
            );
          })}
        </nav>

        {base && (
          <section aria-labelledby="ye-sheet-notifications" className="mt-4">
            <h3 id="ye-sheet-notifications" className="mb-1.5 flex items-center gap-2 px-1 text-[13px] font-semibold text-muted-foreground">
              <Bell className="size-4" />
              {t("notifications")}
              {count > 0 && (
                <span className="rounded-full bg-primary px-1.5 py-px text-[11px] font-semibold leading-4 text-primary-foreground">{count > 99 ? "99+" : count}</span>
              )}
            </h3>
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <iframe
                title={t("notifications")}
                src={embedSrc("notifications")}
                className="block h-[340px] w-full border-0 bg-transparent"
                style={{ colorScheme: mode }}
                sandbox={SANDBOX}
                allow="clipboard-read; clipboard-write"
              />
            </div>
          </section>
        )}

        <div className="mt-4 overflow-hidden rounded-lg border border-border bg-card">
          {appSettingsUrl && (
            <a href={appSettingsUrl} className={rowClass}>
              <Sliders className="size-[18px] text-muted-foreground" />
              <span className="flex-1 text-left">{t("appSettings")}</span>
              <ChevronRight className="size-4 text-muted-foreground" />
            </a>
          )}
          <div className={`px-3.5 py-3 ${appSettingsUrl ? "border-t border-border" : ""}`}>
            <p id="ye-sheet-theme" className="mb-2 text-[13px] font-semibold text-muted-foreground">{t("theme")}</p>
            <div role="radiogroup" aria-labelledby="ye-sheet-theme" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
              {themes.map(({ m, Icon, label }) => {
                const active = themeMode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => applyTheme(m)}
                    className={`flex h-11 items-center justify-center gap-1.5 rounded-md text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                      active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-4" />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border border-border text-[15px] font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <LogOut className="size-[18px]" />
          {t("signOut")}
        </button>
      </BottomSheet>

      <BottomSheet open={appsOpen} onClose={() => setAppsOpen(false)} title={t("apps")} closeLabel={t("close")} tall flush>
        {base ? (
          <iframe
            title={t("appList")}
            src={embedSrc(appsFrame)}
            className="min-h-0 w-full flex-1 rounded-b-[28px] border-0 bg-background"
            style={{ colorScheme: mode }}
            sandbox={SANDBOX}
            allow="clipboard-read; clipboard-write"
          />
        ) : (
          <p className="px-4 py-6 text-[15px] text-muted-foreground">{t("appListUnavailable")}</p>
        )}
      </BottomSheet>
    </>
  );
}
