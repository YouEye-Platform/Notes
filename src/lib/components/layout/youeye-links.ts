/**
 * Where YouEye's one button leads on a phone, worked out from the header config this app received.
 *
 * Kept free of React so a test can check it against every dashboard this app version meets: the
 * Market serves one version of the app to boxes on older and newer YouEye releases alike, and a box
 * that could not answer the header config sends nothing at all. So every link has a fallback (the
 * dashboard is this app's host without its first label), and the sheet understands the messages of
 * both the older and the newer app list.
 *
 * The account menu (the picture at the top right, and the sheet behind the phone's picture) is the
 * dashboard's own (`/embed/account`): this file says where its frame is and what its messages ask.
 */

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

export type SheetFrame = "drawer" | "launcher";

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

/** What a message from the app list's frame asks of the sheet. */
export type SheetMessage =
  | { kind: "close" }
  | { kind: "open-launcher" };

/**
 * The app list's message, when it comes from the dashboard's origin (`origin`, from `dashboardOrigin`), from the
 * sheet's own frame (`fromFrame`) and while that sheet is open (`open`); null for anything else. The page holds
 * other frames of the dashboard (the header's drawer, launcher, bell and account menu), which send the same
 * messages: the drawer's "All apps" is for the header's own All apps, and must not open this sheet too.
 */
export function readSheetMessage(
  event: { origin: string; data: unknown },
  origin: string,
  fromFrame: boolean,
  open: boolean,
): SheetMessage | null {
  if (!origin || event.origin !== origin || !fromFrame || !open) return null;
  const message = event.data as { type?: unknown; command?: unknown } | null;
  if (!message || typeof message !== "object") return null;
  if (message.type === "youeye:close") return { kind: "close" };
  if (message.type === "youeye:overlay-command" && message.command === "open-launcher") {
    return { kind: "open-launcher" };
  }
  return null;
}

/** The account menu's frame: the panel (`surface=panel`) or the phone sheet's body (`surface=sheet`). */
export function accountFrameSrc(
  base: string,
  surface: "panel" | "sheet",
  { mode, appId }: { mode: "light" | "dark"; appId?: string | null },
): string {
  if (!base) return "";
  const params = new URLSearchParams({ surface, mode });
  const app = String(appId ?? "").replace(/^ye-/, "");
  if (app) params.set("app", app);
  return `${base}/embed/account?${params.toString()}`;
}

export type ThemeMode = "light" | "dark" | "system";

/** What a message from the account menu's frame asks of this page. */
export type AccountMessage =
  | { kind: "ready" }
  | { kind: "close" }
  | { kind: "theme"; mode: ThemeMode }
  | { kind: "sign-out" }
  | { kind: "open-apps" }
  | { kind: "resize"; height: number }
  | { kind: "unread"; count: number };

/**
 * The account menu's message, when it comes from the dashboard's origin (`origin`, from `dashboardOrigin`)
 * and from the menu's own frame (`fromFrame`); null for anything else, so another page cannot sign this
 * one out or change its look.
 */
export function readAccountMessage(
  event: { origin: string; data: unknown },
  origin: string,
  fromFrame: boolean,
): AccountMessage | null {
  if (!origin || event.origin !== origin || !fromFrame) return null;
  const data = event.data as { type?: unknown; mode?: unknown; height?: unknown; unread_count?: unknown } | null;
  if (!data || typeof data !== "object") return null;
  switch (data.type) {
    case "youeye:account-ready":
      return { kind: "ready" };
    case "youeye:account-close":
      return { kind: "close" };
    case "youeye:account-theme":
      return data.mode === "light" || data.mode === "dark" || data.mode === "system" ? { kind: "theme", mode: data.mode } : null;
    case "youeye:account-sign-out":
      return { kind: "sign-out" };
    case "youeye:account-open-apps":
      return { kind: "open-apps" };
    case "youeye:resize":
      return typeof data.height === "number" && Number.isFinite(data.height) && data.height >= 0
        ? { kind: "resize", height: Math.ceil(data.height) }
        : null;
    case "youeye:notifications":
      return typeof data.unread_count === "number" && Number.isFinite(data.unread_count)
        ? { kind: "unread", count: Math.max(0, Math.floor(data.unread_count)) }
        : null;
    default:
      return null;
  }
}

/** The page's look for a mode: "system" follows the device. */
export function themeClassFor(mode: ThemeMode, prefersDark: boolean): "light" | "dark" {
  if (mode === "system") return prefersDark ? "dark" : "light";
  return mode;
}

/**
 * The device's light or dark setting the page follows while the look is System: set by the page's first script
 * (`generateSystemThemeScript`) when it opened in System, or here.
 */
type DeviceFollower = { query: MediaQueryList; put: () => void };
type FollowingWindow = { __youeyeThemeFollow?: DeviceFollower | null };

/**
 * Puts the look on the page at once (the menu has already saved it for the person). System follows the device
 * from then on, as it does after a reload; Light or Dark stops following it, whoever started it.
 */
export function applyThemeMode(mode: ThemeMode) {
  const html = document.documentElement;
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const put = () => {
    html.classList.remove("dark", "light");
    html.classList.add(themeClassFor(mode, query.matches));
  };
  put();
  const page = window as unknown as FollowingWindow;
  const before = page.__youeyeThemeFollow;
  before?.query.removeEventListener?.("change", before.put);
  page.__youeyeThemeFollow = null;
  if (mode === "system" && query.addEventListener) {
    query.addEventListener("change", put);
    page.__youeyeThemeFollow = { query, put };
  }
}

/** Signs out of this app its own way: its logout route ends the session and says where to go next. */
export async function signOutOfApp() {
  let next = SIGN_IN;
  try {
    const res = await fetch("/api/auth/logout", { method: "POST" });
    const data = (await res.json()) as { redirect?: unknown };
    if (typeof data?.redirect === "string" && data.redirect) next = data.redirect;
  } catch {
    // Signed out or not, sign-in is where the person goes next.
  }
  window.location.href = next;
}

/** Where a signed-out person goes when the logout route names nowhere: this app's sign-in. */
const SIGN_IN = "/api/auth/sso";

/** The trigger's place, for the menu's panel to stand under it. */
export function anchorOf(element: Element | null): { top: number; right: number; bottom: number; left: number } | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left };
}

/**
 * Where the phone's shell (the floating bar, YouEye's button) stands in for the desktop header: a narrow window
 * or the installed app. The same query as the stylesheet's, which hides the header's buttons there; their
 * overlay frames (the drawer, All apps, the bell's list, the account menu) load only where the header shows.
 */
export const PHONE_SHELL_MEDIA = "(max-width: 640px), (display-mode: standalone)";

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
