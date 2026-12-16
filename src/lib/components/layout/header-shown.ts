"use client";

/**
 * Whether the desktop header's buttons show: not on a phone's width, not in the installed app, where the phone's
 * shell (the floating bar, YouEye's button) stands in for them and the stylesheet hides them. Their overlay frames
 * (the drawer and All apps, the bell's list, the account menu) load only while it is true, so a phone never loads
 * the pages of buttons it cannot show. False on the server and until the page knows its width.
 */

import { useSyncExternalStore } from "react";
import { PHONE_SHELL_MEDIA } from "./youeye-links";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE_SHELL_MEDIA);
  query.addEventListener?.("change", onChange);
  return () => query.removeEventListener?.("change", onChange);
}

export function useHeaderShown(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => !window.matchMedia(PHONE_SHELL_MEDIA).matches,
    () => false,
  );
}
