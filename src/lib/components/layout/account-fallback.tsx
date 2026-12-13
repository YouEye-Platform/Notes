"use client";

/**
 * What the account menu shows when the dashboard's menu does not answer (a dashboard too old to have it, a
 * sign-in that ended there, no network): this app's own short menu, so the picture never opens to nothing. A
 * line that says the menu can't be reached, Home (the dashboard) and Sign out of this app. With `at` it is a
 * panel under the picture with a cover that closes it; without, the body of the phone sheet.
 */

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { signOutOfApp } from "./youeye-links";

interface AccountFallbackProps {
  /** The dashboard's address, for Home; empty: no Home row. */
  base: string;
  /** Where the panel stands (from the window's top and right edges); absent in the sheet. */
  at?: { top: number; right: number } | null;
  onClose?: () => void;
}

const ROW = "flex w-full items-center rounded-lg px-3 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent";

export function AccountFallback({ base, at, onClose }: AccountFallbackProps) {
  const t = useTranslations("shell");
  const box = useRef<HTMLDivElement | null>(null);

  // The panel takes the focus, as the menu would; the sheet keeps its own.
  useEffect(() => {
    if (at) box.current?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
  }, [at]);

  const row = at ? `${ROW} h-9 text-sm` : `${ROW} h-12 text-[15px]`;
  const body = (
    <div ref={box} data-account-fallback={at ? "panel" : "sheet"} className="flex flex-col gap-0.5">
      <p role="status" className={at ? "px-3 pb-1.5 pt-2 text-sm text-muted-foreground" : "px-3 pb-2 pt-3 text-[15px] text-muted-foreground"}>
        {t("accountUnavailable")}
      </p>
      {base && (
        <a href={base} className={row}>
          {t("home")}
        </a>
      )}
      <button type="button" onClick={() => void signOutOfApp()} className={row}>
        {t("signOut")}
      </button>
    </div>
  );
  if (!at) return body;

  return createPortal(
    <>
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={onClose} className="fixed inset-0 z-[60] cursor-default bg-transparent" />
      <div
        role="dialog"
        aria-label={t("you")}
        style={{ top: at.top, right: at.right }}
        className="fixed z-[61] w-64 max-w-[calc(100vw-16px)] rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg"
      >
        {body}
      </div>
    </>,
    document.body,
  );
}
