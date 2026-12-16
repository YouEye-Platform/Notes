import { getPageSession } from "@/lib/auth/page-session";
import { createApiClient } from "@/lib/api";
import { AppHeader } from "@/lib/components/layout";
import { InstallBanner } from "@/components/pwa/install-banner";
import { StickyNote } from "lucide-react";
import { LaunchRequirementsBanner } from "@/components/launch-requirements-banner";

const api = createApiClient("ye-notes");

/**
 * The app's own pages: the header (and the phone's bar) above them. The embeds (`src/app/embed/`) are outside this
 * group, so the server never sends them the header or the overlay frames its buttons load. The URLs are the same: a
 * folder in parentheses is not part of the path.
 */
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getPageSession().catch(() => null);

  const launchRequirements = session
    ? await api.getLaunchRequirements(session.userId, process.env.NOTES_EXTERNAL_URL || process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL)
    : null;

  return (
    <>
      {session && (
        <AppHeader
          appId="ye-notes"
          appName="Notes"
          appIcon={<StickyNote className="h-5 w-5" />}
        />
      )}
      {session && <LaunchRequirementsBanner appName="Notes" requirements={launchRequirements} />}
      <main>{children}</main>
      <InstallBanner appName="Notes" />
    </>
  );
}
