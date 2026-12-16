"use client";

/**
 * PhoneBar — this app on a phone: its own places in YouEye's floating bar, then YouEye's one button. The
 * places are the app's (its header's `navItems`, each with an icon); with fewer than two there is no bar,
 * only YouEye's button in the corner, and the app keeps its screen. The app's own pages render it (their
 * layout, with the header); its embeds (`/embed/…`) render neither.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { CORNER_BUTTON_CLASS, FLOATING_BAR_CLASS, SLOT_CLASS, pillClassName } from "./tab-parts";
import { YouEyeButton, type YouEyeButtonProps } from "./youeye-button";
import { phoneShellKind } from "./youeye-links";

export interface PhonePlace {
  label: string;
  href: string;
  /** The place's icon (a Lucide icon element). */
  icon: ReactNode;
  /** The app's main action (e.g. a new note): a filled circle. */
  primary?: boolean;
}

export function PhoneBar({ places, ...you }: { places: PhonePlace[] } & YouEyeButtonProps) {
  const shell = useTranslations("shell");
  const pathname = usePathname() ?? "/";
  const current = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

  if (phoneShellKind(places) === "corner") {
    return (
      <div className={CORNER_BUTTON_CLASS}>
        <YouEyeButton {...you} />
      </div>
    );
  }

  return (
    <nav aria-label={shell("navLabel")} className={FLOATING_BAR_CLASS}>
      {places.map((place) => {
        const active = !place.primary && current(place.href);
        return (
          <Link
            key={place.href}
            href={place.href}
            prefetch={false}
            aria-label={place.label}
            title={place.label}
            aria-current={active ? "page" : undefined}
            className={SLOT_CLASS}
          >
            <span className={pillClassName(active, place.primary)}>{place.icon}</span>
          </Link>
        );
      })}
      <YouEyeButton {...you} />
    </nav>
  );
}
