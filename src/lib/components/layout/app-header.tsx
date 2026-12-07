import { getTranslations as getInterfaceTranslations } from "next-intl/server";

import Link from "next/link";
/**
 * AppHeader — the universal YouEye header, identical across the UI, Settings,
 * and every native app. The ONLY thing that differs per app is the top-left
 * logo/wordart, and that difference is data-driven, not code:
 * branding arrives via `HeaderConfig.navigation.self`.
 *
 * Server component. Fetches session + header config, then renders:
 *   [ logo/wordart ] [ app's center slot ] [ Home · Drawer · Bell · Account ]
 *
 * Usage:
 *   import { AppHeader } from "@/lib/components/layout";
 *
 *   <AppHeader
 *     appId="ye-cinema"
 *     appName="Cinema"
 *     appIcon={<Film className="h-5 w-5" />}
 *     navItems={[{ label: "Discover", href: "/" }, { label: "Search", href: "/search" }]}
 *     appMenuItems={[{ label: "Cinema Preferences", icon: "Film", href: "/settings" }]}
 *   >
 *     {/* optional app-specific center content, e.g. a search box *_/}
 *   </AppHeader>
 */

import { getSession } from "../../auth/session";
import { createApiClient } from "../../api";
import { AppDrawer } from "./app-drawer";
import { NotificationBell } from "./notification-bell";
import { UserMenu } from "./user-menu";
import { HomeButton } from "./home-button";
import { BrandedAppTitle } from "./branded-app-title";
import { PhoneBar } from "./phone-bar";
import { phonePlaces } from "./youeye-links";
import type { PlatformMenuItem, SelfBranding } from "../../types";
import * as LucideIcons from "lucide-react";

function kebabToPascal(s: string): string {
  return s.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
}

interface NavItem {
  label: string;
  href: string;
  /** On a phone the app's places sit in YouEye's floating bar, icons only: a Lucide icon name in
   *  kebab-case (e.g. "sticky-note"). Places without one stay off the bar. */
  icon?: string;
  /** The app's main action (e.g. a new note): a filled circle in the bar. */
  primary?: boolean;
}

interface AppMenuItem {
  label: string;
  icon: string;
  href: string;
}

interface AppHeaderProps {
  /** App ID for API calls, e.g. "ye-cinema" */
  appId: string;
  /** Display name, e.g. "Cinema" (fallback when no custom branding) */
  appName: string;
  /** Icon element rendered next to the app name (fallback when no custom icon) */
  appIcon: React.ReactNode;
  /** The app's places: the centered slot on a desktop, the floating bar on a phone (with an icon) */
  navItems?: NavItem[];
  /** App-specific items in the account menu dropdown */
  appMenuItems?: AppMenuItem[];
  /** Optional app-specific controls rendered in the centered header slot */
  children?: React.ReactNode;
}

export async function AppHeader({
  appId,
  appName,
  appIcon,
  navItems,
  appMenuItems,
  children,
}: AppHeaderProps) {
  const translateInterface = await getInterfaceTranslations("interface");

  const session = await getSession();
  if (!session) return null;

  const api = createApiClient(appId);
  const headerConfig = await api.fetchHeaderConfig(session.userId);

  const user = headerConfig?.user ?? {
    id: session.userId,
    name: session.name ?? session.username,
    username: session.username,
    email: session.email,
    is_admin: session.isAdmin,
  };

  const unreadCount = headerConfig?.notifications?.unread_count ?? 0;
  const uiBaseUrl = headerConfig?.ui_base_url ?? "";
  const platformItems: PlatformMenuItem[] | undefined = headerConfig?.user_menu?.platform_items;
  const appSettingsUrl: string | undefined = headerConfig?.user_menu?.app_settings_url;

  // Merge caller-supplied app menu items with the platform-provided "App Settings" link
  const mergedAppItems = [
    ...(appMenuItems ?? []),
    ...(appSettingsUrl ? [{ label: translateInterface("mda645334193e"), icon: "Sliders", href: appSettingsUrl }] : []),
  ];

  // Per-app branding. The full app list is stripped from
  // service calls (app-list security fix); each native app receives ONLY its own
  // branding via `navigation.self`, which is what restores the logo/wordart.
  const self: SelfBranding | null = headerConfig?.navigation?.self ?? null;
  const displayMode = self?.header_display_mode ?? "logo-text";
  const brandingCss = self?.branding_css
    ? (self.branding_css as unknown as React.CSSProperties)
    : undefined;
  const brandingFontUrl = self?.branding_font_url ?? null;
  const brandingCssChars = self?.branding_css_chars ?? null;

  const displayName = self?.custom_name ?? appName;
  const customIcon = self?.custom_icon_url ?? null;

  // Render custom icon or fall back to the prop
  let renderedIcon: React.ReactNode = appIcon;
  if (customIcon) {
    if (customIcon.startsWith("emoji:")) {
      renderedIcon = <span className="text-lg leading-none">{customIcon.replace("emoji:", "")}</span>;
    } else if (customIcon.startsWith("/") || customIcon.startsWith("http") || customIcon.startsWith("data:")) {
      // eslint-disable-next-line @next/next/no-img-element
      renderedIcon = <img src={customIcon} alt="" className="h-5 w-5 rounded object-cover" />;
    } else {
      const IconComp = (LucideIcons as Record<string, unknown>)[kebabToPascal(customIcon)];
      if (IconComp != null) {
        const LucideIcon = IconComp as React.ComponentType<{ className?: string }>;
        renderedIcon = <LucideIcon className="h-5 w-5" />;
      }
    }
  }

  const resolvedFontUrl = brandingFontUrl
    ? brandingFontUrl.startsWith("http")
      ? brandingFontUrl
      : `${uiBaseUrl}${brandingFontUrl}`
    : null;

  // On a phone: the app's places with icons, in YouEye's floating bar (two or more; else only
  // YouEye's button, in the corner).
  const places = phonePlaces(navItems, (name) => {
    const Icon = (LucideIcons as Record<string, unknown>)[kebabToPascal(name)];
    if (Icon == null) return null;
    const PlaceIcon = Icon as React.ComponentType<{ className?: string }>;
    return <PlaceIcon />;
  });

  const centerContent = children ?? (
    navItems && navItems.length > 0 ? (
      <nav className="hidden md:flex items-center justify-center gap-1">
        {navItems.map((item) => (
          <a
            key={item.href}
            href={item.href}
            className="px-3 py-1.5 text-sm rounded-md hover:bg-accent/50 transition-colors text-muted-foreground"
          >
            {item.label}
          </a>
        ))}
      </nav>
    ) : null);

  return (
    <>
      <header className="ye-mobile-top-header sticky top-0 z-50 grid h-14 max-[640px]:h-12 grid-cols-[minmax(0,1fr)_minmax(0,640px)_minmax(0,1fr)] items-center gap-3 border-b border-border/40 bg-background/95 px-4 backdrop-blur-md">
        <Link
          href="/"
          className="flex min-w-0 items-center justify-start gap-2 font-semibold text-foreground hover:text-foreground/80 transition-colors"
          title={displayName}
         prefetch={false}>
          {displayMode !== "text-only" && renderedIcon}
          {displayMode !== "icon-only" &&
            (brandingCss ? (
              <BrandedAppTitle
                name={displayName}
                css={brandingCss}
                fontUrl={resolvedFontUrl}
                charTransforms={brandingCssChars}
              />
            ) : (
              <span>{displayName}</span>
            ))}
        </Link>

        <div className="ye-mobile-top-center flex min-w-0 items-center justify-center">{centerContent}</div>

        <div className="ye-mobile-top-actions flex min-w-0 items-center justify-end gap-1">
          <HomeButton uiBaseUrl={uiBaseUrl} />
          <AppDrawer uiBaseUrl={uiBaseUrl} />
          <NotificationBell initialCount={unreadCount} uiBaseUrl={uiBaseUrl} />
          <UserMenu
            username={user.username ?? user.name ?? ""}
            email={user.email ?? ""}
            isAdmin={user.is_admin ?? false}
            avatarUrl={headerConfig?.user?.avatar_url}
            uiBaseUrl={uiBaseUrl}
            platformItems={platformItems}
            appItems={mergedAppItems}
          />
        </div>
      </header>

      <PhoneBar
        places={places}
        username={user.name ?? user.username ?? ""}
        email={user.email ?? ""}
        isAdmin={user.is_admin ?? false}
        avatarUrl={headerConfig?.user?.avatar_url}
        initialCount={unreadCount}
        uiBaseUrl={uiBaseUrl}
        platformItems={platformItems}
        appSettingsUrl={appSettingsUrl}
      />
    </>
  );
}
