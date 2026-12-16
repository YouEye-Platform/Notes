"use client";


import { useTranslations as useInterfaceTranslations } from "next-intl";
/**
 * App Drawer — native host shell.
 *
 * The native app owns only the trigger button and a sandboxed fullscreen iframe.
 * The YouEye UI /embed routes own drawer/launcher chrome, sizing, scroll,
 * transparency, animation, and outside-click close behavior.
 *
 * It acts only on its own two frames' messages: the page holds other frames of the
 * dashboard (the phone's app list, the bell's, the account menu's), and the drawer's
 * "All apps" must open one All apps, not one per shell. The frames load only while
 * the header's buttons show (`useHeaderShown`): a phone has its own shell.
 */



import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { useHeaderShown } from "./header-shown";

interface AppDrawerProps {
  /** Root UI origin (e.g. https://example.com) from header config `ui_base_url`. */
  uiBaseUrl?: string;
}

type OverlayKind = "drawer" | "launcher";

const SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation";

function DotsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      {[4, 12, 20].map((cy) => [4, 12, 20].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="2" />))}
    </svg>
  );
}

/** Ctrl+K on Windows and Linux, Cmd+K on a Mac: the dashboard's shortcut for the drawer's search. */
function isDrawerSearchShortcut(event: KeyboardEvent): boolean {
  if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return false;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

function resolveMode(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function OverlayFrame({
  kind,
  frameRef,
  active,
  preload,
  base,
  origin,
  mode,
  focus,
}: {
  kind: OverlayKind;
  /** The frame, for the host to tell its messages from other frames'. */
  frameRef: MutableRefObject<HTMLIFrameElement | null>;
  active: boolean;
  preload: boolean;
  base: string;
  origin: string;
  mode: "light" | "dark";
  /** Opened with Ctrl+K / Cmd+K: the drawer puts the cursor in its search. */
  focus?: "search";
}) {
  const translateInterface = useInterfaceTranslations("interface");

  const iframeRef = frameRef;
  const [mounted, setMounted] = useState(active || preload);
  const [loaded, setLoaded] = useState(false);
  const src = useMemo(() => (base ? `${base}/embed/${kind}?mode=${mode}` : null), [base, kind, mode]);
  const targetOrigin = origin || "*";

  useEffect(() => {
    if (active || preload) setMounted(true);
  }, [active, preload]);

  useEffect(() => {
    setLoaded(false);
  }, [src]);

  const postVisibility = useCallback(() => {
    if (!src) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "youeye:overlay-visibility", kind, open: active, ...(active && focus ? { focus } : {}) },
      targetOrigin
    );
  }, [active, focus, iframeRef, kind, src, targetOrigin]);

  useEffect(() => {
    if (!mounted || !loaded) return;
    postVisibility();
  }, [loaded, mounted, postVisibility]);

  if (!mounted || !src) return null;

  return createPortal(
    <iframe
      ref={iframeRef}
      src={src}
      className={`fixed inset-0 z-[60] h-screen w-screen border-0 bg-transparent transition-opacity duration-100 ${
        active && loaded ? "pointer-events-auto" : "pointer-events-none"
      }`}
      style={{ colorScheme: mode, opacity: active && loaded ? 1 : 0 }}
      title={translateInterface("m17755da34536", { value0: kind === "drawer" ? translateInterface("m6880ed028305") : kind === "launcher" ? translateInterface("mf290ead4af85") : translateInterface("m788011833a5a") })}
      sandbox={SANDBOX}
      allow="clipboard-read; clipboard-write"
      onLoad={() => {
        setLoaded(true);
        window.setTimeout(postVisibility, 0);
      }}
    />,
    document.body
  );
}

export function AppDrawer({ uiBaseUrl }: AppDrawerProps) {
  const translateInterface = useInterfaceTranslations("interface");

  const [overlay, setOverlay] = useState<OverlayKind | null>(null);
  const [prewarm, setPrewarm] = useState(false);
  const [mode, setMode] = useState<"light" | "dark">("light");
  const [mounted, setMounted] = useState(false);
  const [focusSearch, setFocusSearch] = useState(false);
  const shown = useHeaderShown();
  const drawerFrame = useRef<HTMLIFrameElement | null>(null);
  const launcherFrame = useRef<HTMLIFrameElement | null>(null);

  const base = uiBaseUrl ? uiBaseUrl.replace(/\/$/, "") : "";
  const origin = useMemo(() => {
    if (!base) return "";
    try {
      return new URL(base).origin;
    } catch {
      return base;
    }
  }, [base]);

  useEffect(() => setMounted(true), []);

  // Only while the button shows: on a phone the frames would load for nothing.
  const warmOverlays = useCallback(() => {
    if (!base || !shown) return;
    setMode(resolveMode());
    setPrewarm(true);
  }, [base, shown]);

  // An open takes the page's mode even where the button is hidden (Ctrl+K in an installed app): warming does not.
  const openOverlay = useCallback((kind: OverlayKind, search = false) => {
    setMode(resolveMode());
    warmOverlays();
    setFocusSearch(search);
    setOverlay(kind);
  }, [warmOverlays]);

  // Ctrl+K (Cmd+K on a Mac) opens the drawer with the cursor in its search, as on the dashboard.
  useEffect(() => {
    if (!base) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!isDrawerSearchShortcut(event)) return;
      event.preventDefault();
      openOverlay("drawer", true);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [base, openOverlay]);

  useEffect(() => {
    if (!base || !mounted || !shown) return;
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (idleWindow.requestIdleCallback) {
      const handle = idleWindow.requestIdleCallback(warmOverlays, { timeout: 1200 });
      return () => idleWindow.cancelIdleCallback?.(handle);
    }
    const handle = window.setTimeout(warmOverlays, 600);
    return () => window.clearTimeout(handle);
  }, [base, mounted, shown, warmOverlays]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (origin && event.origin !== origin) return;
      // Only this drawer's own frames: the phone's app list sends the same messages.
      const own = [drawerFrame.current, launcherFrame.current].some((frame) => !!frame && event.source === frame.contentWindow);
      if (!own) return;
      if (event.data?.type === "youeye:close") {
        setOverlay(null);
        return;
      }
      if (event.data?.type === "youeye:overlay-command" && event.data?.command === "open-launcher") {
        setMode(resolveMode());
        warmOverlays();
        setOverlay("launcher");
      }
      // Ctrl+K / Cmd+K pressed inside an overlay (the keys reach the overlay, not this page).
      if (event.data?.type === "youeye:overlay-command" && event.data?.command === "open-drawer") {
        openOverlay("drawer", true);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [openOverlay, origin, warmOverlays]);

  useEffect(() => {
    if (!overlay) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOverlay(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlay]);

  return (
    <>
      <button
        className="inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors hover:bg-accent disabled:opacity-50"
        aria-label={translateInterface("m89dd748442c1")}
        disabled={!base}
        onFocus={warmOverlays}
        aria-keyshortcuts="Control+K Meta+K"
        onClick={() => openOverlay("drawer")}
        onPointerEnter={warmOverlays}
      >
        <DotsIcon className="h-4 w-4" />
      </button>

      {mounted && (
        <>
          <OverlayFrame
            kind="drawer"
            frameRef={drawerFrame}
            active={overlay === "drawer"}
            focus={focusSearch ? "search" : undefined}
            preload={prewarm}
            base={base}
            origin={origin}
            mode={mode}
          />
          <OverlayFrame
            kind="launcher"
            frameRef={launcherFrame}
            active={overlay === "launcher"}
            preload={prewarm}
            base={base}
            origin={origin}
            mode={mode}
          />
        </>
      )}
    </>
  );
}
