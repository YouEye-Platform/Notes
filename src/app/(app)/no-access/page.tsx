import { getTranslations as getInterfaceTranslations } from "next-intl/server";
import { postLogoutRedirectUri } from "@/lib/routes/auth";

/**
 * YouEye ID would not sign the person in to Notes: they may not use it (the box's owner took the access away or never
 * gave it), or they didn't allow it. The sign-in callback sends them here instead of starting the sign-in again.
 */
export default async function NoAccessPage() {
  const translateInterface = await getInterfaceTranslations("interface");
  const dashboard = postLogoutRedirectUri(process.env.NOTES_EXTERNAL_URL || process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "");

  return (
    <div className="flex min-h-[80vh] flex-col items-center justify-center p-6 text-center">
      <h1 className="mb-2 text-2xl font-bold text-foreground">{translateInterface("mc8fe381690c9")}</h1>
      <p className="mb-6 max-w-md text-muted-foreground">{translateInterface("m61f2199566e6")}</p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        {dashboard ? (
          <a href={dashboard} className="rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors">
            {translateInterface("m7a9470bc1c1b")}
          </a>
        ) : null}
        <a href="/api/auth/sso" className="rounded-lg border border-border px-5 py-2.5 text-sm font-medium text-foreground hover:bg-muted transition-colors">
          {translateInterface("md8b8392e2c54")}
        </a>
      </div>
    </div>
  );
}
