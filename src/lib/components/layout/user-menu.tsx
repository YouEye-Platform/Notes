"use client";

/**
 * The account menu at the top right: your picture here, the menu itself the dashboard's
 * (`/embed/account?surface=panel`), the same one the dashboard, Settings, the Market and every other app
 * show, with this app's settings row. The button keeps the shared trigger's look (it draws before the
 * frame loads); the frame is a transparent full-window overlay, loaded after the first paint, in which the
 * menu draws its panel under this button. A click outside the panel or Escape closes it and the focus comes
 * back here. Appearance is saved by the menu; this page only puts it on at once. Sign out is this app's own.
 *
 * The frame is shown only once the menu in it says it is ready (`youeye:account-ready`), never on its load
 * alone: a dashboard too old to have the menu, or a sign-in page in its place, would otherwise lie over the
 * page and take its clicks and keys. While it waits nothing is drawn, so a click or the focus anywhere else
 * ends the wait. No answer within a few seconds of opening: this app's own short menu (`account-fallback.tsx`)
 * for the rest of that open (a late answer never takes its place under the pointer), and a fresh frame for the
 * next one. Hidden, the frame is inert, and what it says, ready aside, is not acted on. It is loaded ahead only while
 * the picture shows (`useHeaderShown`): on a phone YouEye's button has the menu.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import {
  accountFrameSrc,
  anchorOf,
  applyThemeMode,
  dashboardOrigin,
  readAccountMessage,
  signOutOfApp,
} from "./youeye-links";
import { usePlatformBase } from "./youeye-button";
import { AccountFallback } from "./account-fallback";
import { useHeaderShown } from "./header-shown";

interface UserMenuProps {
  /** The person's name, for the initials while there is no picture. */
  username: string;
  /** Absolute avatar image URL; falls back to initials when absent. */
  avatarUrl?: string | null;
  /** The dashboard's address (header config `ui_base_url`). */
  uiBaseUrl?: string;
  /** This app's id, for its settings row in the menu. */
  appId: string;
}

const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation";

/** How long an opened menu waits for the frame's answer before this app's own short menu shows. */
const ANSWER_WAIT_MS = 4000;

function resolveMode(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function initialsOf(name: string) {
  return (
    (name || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "YE"
  );
}

export function UserMenu({ username, avatarUrl, uiBaseUrl, appId }: UserMenuProps) {
  const shell = useTranslations("shell");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [open, setOpen] = useState(false);
  // Both only ever turn on in the browser (after the first paint, or a click), so the frame never renders on the server.
  const [preload, setPreload] = useState(false);
  // The frame whose menu said it is ready (its address and its try); each open, and the open the wait ran out on.
  const [readyId, setReadyId] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState(0);
  const [waitedOut, setWaitedOut] = useState(0);
  const [fallbackAt, setFallbackAt] = useState<{ top: number; right: number } | null>(null);
  const [mode, setMode] = useState<"light" | "dark">("light");
  // The look the frame is loaded with; later changes reach it from inside (the menu changes it itself).
  const [frameMode, setFrameMode] = useState<"light" | "dark" | null>(null);
  const [failedImage, setFailedImage] = useState<string | null>(null);

  const base = usePlatformBase(uiBaseUrl);
  const headerShown = useHeaderShown();
  const origin = useMemo(() => dashboardOrigin(base), [base]);
  const src = useMemo(() => (frameMode ? accountFrameSrc(base, "panel", { mode: frameMode, appId }) : ""), [base, frameMode, appId]);

  const frameId = src ? `${src}#${attempt}` : "";
  const ready = !!frameId && readyId === frameId;
  const gaveUp = waitedOut === opened;
  const shown = open && ready && !gaveUp;
  const unavailable = open && gaveUp;
  const waiting = open && !shown && !unavailable;

  // Loaded after the first paint, so the menu opens at once.
  const warm = useCallback(() => {
    if (!base) return;
    const now = resolveMode();
    setMode(now);
    setFrameMode((loadedWith) => loadedWith ?? now);
    setPreload(true);
  }, [base]);
  useEffect(() => {
    if (!base || !headerShown) return;
    const idle = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (idle.requestIdleCallback) {
      const handle = idle.requestIdleCallback(warm, { timeout: 1500 });
      return () => idle.cancelIdleCallback?.(handle);
    }
    const handle = window.setTimeout(warm, 800);
    return () => window.clearTimeout(handle);
  }, [base, headerShown, warm]);

  const post = useCallback(
    (message: unknown) => {
      if (origin) frameRef.current?.contentWindow?.postMessage(message, origin);
    },
    [origin],
  );

  const tellFrame = useCallback(() => {
    const rect = anchorOf(triggerRef.current);
    if (rect) post({ type: "youeye:account-anchor", rect });
    post({ type: "youeye:overlay-visibility", kind: "account", open: shown });
  }, [shown, post]);

  useEffect(() => {
    if (ready) tellFrame();
  }, [ready, tellFrame]);

  // Opened: the keys go to the frame, where the menu puts the focus in its panel.
  useEffect(() => {
    if (shown) frameRef.current?.focus({ preventScroll: true });
  }, [shown]);

  // Opened and no answer yet: wait a little, then this app's own short menu, and a fresh frame for the next open.
  useEffect(() => {
    if (!open || ready) return;
    const handle = window.setTimeout(() => {
      setWaitedOut(opened);
      setAttempt((count) => count + 1);
    }, ANSWER_WAIT_MS);
    return () => window.clearTimeout(handle);
  }, [open, ready, opened]);

  // Waiting, nothing is drawn: a click or the focus anywhere but the picture means the person moved on.
  useEffect(() => {
    if (!waiting) return;
    const away = (event: Event) => {
      if (!triggerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("focusin", away, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("focusin", away, true);
    };
  }, [waiting]);

  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const message = readAccountMessage(event, origin, !!frameRef.current && event.source === frameRef.current.contentWindow);
      if (!message) return;
      if (message.kind === "ready") {
        setReadyId(frameId);
        tellFrame();
      }
      // A hidden menu can't be used: anything else it says now is not the person's.
      if (!shown) return;
      if (message.kind === "close") close();
      if (message.kind === "theme") {
        applyThemeMode(message.mode);
        setMode(resolveMode());
      }
      if (message.kind === "sign-out") void signOutOfApp();
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin, frameId, shown, tellFrame, close]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onResize = () => tellFrame();
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open, close, tellFrame]);

  const showImage = !!avatarUrl && failedImage !== avatarUrl;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={shell("you")}
        title={shell("you")}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-state={open ? "open" : "closed"}
        disabled={!base}
        onPointerEnter={warm}
        onFocus={warm}
        onClick={() => {
          warm();
          if (!open) {
            const rect = anchorOf(triggerRef.current);
            setFallbackAt(rect ? { top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) } : { top: 56, right: 8 });
            setOpened((count) => count + 1);
          }
          setOpen(!open);
        }}
        className="inline-flex h-9 w-9 items-center justify-center rounded-md outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent"
      >
        <span className="relative flex size-7 shrink-0 overflow-hidden rounded-full">
          <span aria-hidden="true" className="flex size-full items-center justify-center rounded-full bg-muted text-xs">
            {initialsOf(username)}
          </span>
          {showImage && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatarUrl} alt="" className="absolute inset-0 aspect-square size-full object-cover" onError={() => setFailedImage(avatarUrl)} />
          )}
        </span>
      </button>

      {(open || preload) && src &&
        createPortal(
          <iframe
            ref={frameRef}
            key={frameId}
            src={src}
            title={shell("you")}
            sandbox={SANDBOX}
            aria-hidden={!shown}
            inert={!shown}
            tabIndex={shown ? 0 : -1}
            className={`fixed inset-0 z-[60] h-screen w-screen border-0 bg-transparent transition-opacity duration-100 ${
              shown ? "pointer-events-auto" : "pointer-events-none"
            }`}
            style={{ colorScheme: mode, opacity: shown ? 1 : 0, visibility: shown ? "visible" : "hidden" }}
          />,
          document.body,
        )}

      {unavailable && <AccountFallback base={base} at={fallbackAt} onClose={close} />}
    </>
  );
}
