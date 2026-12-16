"use client";

/**
 * YouEye's one button on a phone, as on the dashboard: your picture, with a dot when something waits. It
 * stands for the desktop header's Home, Apps, bell and account menu together, and opens YouEye's sheet,
 * whose body is the dashboard's own (`/embed/account?surface=sheet`): who you are; Home, Apps, Timeline,
 * Settings and this app's settings; your notifications; appearance; sign out. The frame tells its height
 * (`youeye:resize`), so the sheet fits it and scrolls past the screen. Apps opens the dashboard's app list
 * (`/embed/drawer?surface=sheet`) in a full-height sheet; an older dashboard's list asks for its launcher
 * ("All apps"), which opens in the same sheet. Where each frame is, and what its messages ask, is in
 * `youeye-links.ts`; a message counts only from the frame it belongs to (the page holds the desktop header's frames
 * too, which send the same ones), the app list's only while its sheet is open. The frame shows once it has told its height; no answer within a few seconds (a dashboard
 * too old to have the menu, a sign-in that ended there): this app's own short menu (`account-fallback.tsx`).
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { AccountFallback } from "./account-fallback";
import { BottomSheet } from "./bottom-sheet";
import { SLOT_CLASS } from "./tab-parts";
import {
  accountFrameSrc,
  applyThemeMode,
  dashboardBase,
  dashboardOrigin,
  readAccountMessage,
  readSheetMessage,
  sheetFrameSrc,
  signOutOfApp,
} from "./youeye-links";

export interface YouEyeButtonProps {
  username: string;
  isAdmin: boolean;
  avatarUrl?: string | null;
  initialCount: number;
  uiBaseUrl?: string;
  /** This app's id, for its settings row in the sheet. */
  appId: string;
}

const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation";

/** The sheet's body until the frame tells its height. */
const FIRST_HEIGHT = 560;

/** How long an opened sheet waits for the frame's answer before this app's own short menu shows. */
const ANSWER_WAIT_MS = 4000;

/** The dashboard's address: the header config's `ui_base_url`, else this app's host without its subdomain. */
export function usePlatformBase(uiBaseUrl?: string) {
  return useSyncExternalStore(
    noSubscription,
    () => dashboardBase(uiBaseUrl, window.location),
    () => dashboardBase(uiBaseUrl),
  );
}

function noSubscription() {
  return () => {};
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

export function YouEyeButton({ username, isAdmin, avatarUrl, initialCount, uiBaseUrl, appId }: YouEyeButtonProps) {
  const t = useTranslations("shell");

  const [open, setOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [appsFrame, setAppsFrame] = useState<"drawer" | "launcher">("drawer");
  const [mode, setMode] = useState<"light" | "dark">("light");
  // The look the sheet's frame opens with; a change made in it reaches it from inside.
  const [sheetMode, setSheetMode] = useState<"light" | "dark">("light");
  // The count the sheet's list last told, kept while the page's own count it answered is still this one.
  const [told, setTold] = useState<{ from: number; count: number } | null>(null);
  const count = told && told.from === initialCount ? told.count : initialCount;
  const [height, setHeight] = useState<number | null>(null);
  // Each open, and the open the wait for the frame's answer ran out on.
  const [opened, setOpened] = useState(0);
  const [waitedOut, setWaitedOut] = useState(0);
  // No answer in time: this app's own short menu for the rest of this open, even if the frame answers late.
  const unavailable = open && waitedOut === opened;
  const frameShown = height !== null && !unavailable;
  const accountFrame = useRef<HTMLIFrameElement | null>(null);
  const appsFrameRef = useRef<HTMLIFrameElement | null>(null);

  const base = usePlatformBase(uiBaseUrl);
  const origin = useMemo(() => dashboardOrigin(base), [base]);

  const openApps = useCallback(() => {
    setOpen(false);
    setAppsFrame("drawer");
    setAppsOpen(true);
  }, []);

  useEffect(() => {
    if (!open || height !== null) return;
    const handle = window.setTimeout(() => setWaitedOut(opened), ANSWER_WAIT_MS);
    return () => window.clearTimeout(handle);
  }, [open, height, opened]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const fromAccount = !!accountFrame.current && event.source === accountFrame.current.contentWindow;
      const account = readAccountMessage(event, origin, fromAccount);
      if (account) {
        if (account.kind === "resize") setHeight(account.height);
        if (account.kind === "unread") setTold({ from: initialCount, count: account.count });
        // A closed or hidden sheet can't be used: anything else it says now is not the person's.
        if (!open || unavailable) return;
        if (account.kind === "close") setOpen(false);
        if (account.kind === "open-apps") openApps();
        if (account.kind === "theme") {
          applyThemeMode(account.mode);
          setMode(resolveMode());
        }
        if (account.kind === "sign-out") void signOutOfApp();
        return;
      }
      // The app list's frame, only while its sheet is open: the header's drawer on the same page sends the same
      // messages, and its "All apps" is the header's own.
      const fromApps = !!appsFrameRef.current && event.source === appsFrameRef.current.contentWindow;
      const message = readSheetMessage(event, origin, fromApps, appsOpen);
      if (message?.kind === "close") setAppsOpen(false);
      if (message?.kind === "open-launcher") {
        setOpen(false);
        setAppsFrame("launcher");
        setAppsOpen(true);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin, open, appsOpen, unavailable, openApps, initialCount]);

  const fallback = initials(username);
  const accountSrc = useMemo(() => accountFrameSrc(base, "sheet", { mode: sheetMode, appId }), [base, sheetMode, appId]);
  const appsSrc = sheetFrameSrc(base, appsFrame, { mode, isAdmin });

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setMode(resolveMode());
          setSheetMode(resolveMode());
          setHeight(null);
          setOpened((n) => n + 1);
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
        {accountSrc && (
          <iframe
            ref={accountFrame}
            title={t("you")}
            src={accountSrc}
            aria-hidden={!frameShown}
            className="block w-full border-0 bg-transparent transition-opacity duration-100"
            style={{
              colorScheme: mode,
              height: unavailable ? 0 : (height ?? FIRST_HEIGHT),
              opacity: frameShown ? 1 : 0,
              visibility: frameShown ? "visible" : "hidden",
            }}
            sandbox={SANDBOX}
            allow="clipboard-read; clipboard-write"
          />
        )}
        {(!accountSrc || unavailable) && <AccountFallback base={base} />}
      </BottomSheet>

      <BottomSheet open={appsOpen} onClose={() => setAppsOpen(false)} title={t("apps")} closeLabel={t("close")} tall flush>
        {appsSrc ? (
          <iframe
            ref={appsFrameRef}
            title={t("appList")}
            src={appsSrc}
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
