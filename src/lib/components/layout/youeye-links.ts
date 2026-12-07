/**
 * Where YouEye's one button leads on a phone, worked out from the header config this app received.
 *
 * Kept free of React so a test can check it against every dashboard this app version meets: the
 * Market serves one version of the app to boxes on older and newer YouEye releases alike, and a box
 * that could not answer the header config sends nothing at all. So every link has a fallback (the
 * dashboard is this app's host without its first label), and the sheet understands the messages of
 * both the older and the newer app list.
 */

export interface PlatformLink {
  key: string;
  url: string;
}

/** The dashboard's address: the header config's `ui_base_url`, else this app's host without its subdomain. */
export function dashboardBase(
  uiBaseUrl: string | undefined | null,
  location?: { protocol: string; hostname: string } | null,
): string {
  const configured = typeof uiBaseUrl === "string" ? uiBaseUrl.replace(/\/+$/, "") : "";
  if (configured) return configured;
  if (!location) return "";
  const parts = location.hostname.split(".");
  return parts.length > 2 ? `${location.protocol}//${parts.slice(1).join(".")}` : "";
}

/** The origin messages from the dashboard's frames come from ("" when there is no dashboard). */
export function dashboardOrigin(base: string): string {
  if (!base) return "";
  try {
    return new URL(base).origin;
  } catch {
    return base;
  }
}

/** Home, Timeline and Settings on the dashboard. A link is missing only when there is no dashboard. */
export function youEyeLinks(
  base: string,
  platformItems?: readonly PlatformLink[] | null,
): { home?: string; timeline?: string; settings?: string } {
  const settingsItem = Array.isArray(platformItems)
    ? platformItems.find((item) => item?.key === "settings" && typeof item.url === "string" && item.url)
    : undefined;
  let settings: string | undefined;
  if (settingsItem) settings = settingsItem.url.startsWith("/") ? (base ? `${base}${settingsItem.url}` : undefined) : settingsItem.url;
  else settings = base ? `${base}/settings` : undefined;
  return {
    home: base || undefined,
    timeline: base ? `${base}/timeline` : undefined,
    settings,
  };
}

export type SheetFrame = "notifications" | "drawer" | "launcher";

/** The dashboard page shown inside a sheet. The app list is the drawer; an older dashboard's drawer
 *  offers "All apps", which opens its launcher in the same sheet. */
export function sheetFrameSrc(
  base: string,
  frame: SheetFrame,
  { mode, isAdmin }: { mode: "light" | "dark"; isAdmin: boolean },
): string {
  if (!base) return "";
  const params = new URLSearchParams({ surface: "sheet", mode });
  if (frame === "drawer" && isAdmin) params.set("admin", "true");
  return `${base}/embed/${frame}?${params.toString()}`;
}

/** What a message from one of the dashboard's frames asks of the sheet. */
export type SheetMessage =
  | { kind: "unread"; count: number }
  | { kind: "close" }
  | { kind: "open-launcher" };

export function readSheetMessage(data: unknown): SheetMessage | null {
  if (!data || typeof data !== "object") return null;
  const message = data as { type?: unknown; unread_count?: unknown; command?: unknown };
  if (message.type === "youeye:notifications" && typeof message.unread_count === "number") {
    return { kind: "unread", count: message.unread_count };
  }
  if (message.type === "youeye:close") return { kind: "close" };
  if (message.type === "youeye:overlay-command" && message.command === "open-launcher") {
    return { kind: "open-launcher" };
  }
  return null;
}

/**
 * Whether the phone bar belongs on this page: not on the app's embeds (`/embed/…`: widgets, timeline cards,
 * settings frames). The root layout renders the header there too, and a bar in the page, even hidden, gave
 * the embed's body the bar's room at its end: a card on the dashboard grew by that much blank space.
 */
export function phoneBarShown(pathname: string | null | undefined): boolean {
  return !/^\/embed(\/|$)/.test(pathname ?? "/");
}

/** The floating bar with the app's places and YouEye's button at the end, or only YouEye's button in the
 *  corner when the app has fewer than two places. */
export function phoneShellKind(places: readonly unknown[] | null | undefined): "bar" | "corner" {
  return Array.isArray(places) && places.length >= 2 ? "bar" : "corner";
}

/**
 * The app's places for the phone's floating bar: only those with an icon this app knows (a Lucide name
 * in kebab-case). Places without one, as apps wrote them before the floating bar, stay off it, and with
 * fewer than two places there is no bar, only YouEye's button in the corner.
 */
export function phonePlaces<Icon>(
  navItems: readonly { label: string; href: string; icon?: string | null; primary?: boolean | null }[] | null | undefined,
  resolveIcon: (name: string) => Icon | null | undefined,
): { label: string; href: string; primary?: boolean; icon: Icon }[] {
  if (!Array.isArray(navItems)) return [];
  return navItems.flatMap((item) => {
    if (!item || typeof item.icon !== "string" || !item.icon) return [];
    const icon = resolveIcon(item.icon);
    if (icon == null) return [];
    return [{ label: item.label, href: item.href, primary: item.primary === true ? true : undefined, icon }];
  });
}
