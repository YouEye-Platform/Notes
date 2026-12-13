import { getTranslations as getInterfaceTranslations } from "next-intl/server";
import { Bell, StickyNote } from "lucide-react";

/**
 * One notification on the dashboard. The dashboard puts the notification's own title and message in this page's
 * address (YouEye 0.8 and later): an app may send notifications but may not read the inbox, so the address is the
 * only way to them. Both are shown as plain text. A dashboard that passes neither gets the general card.
 */
export default async function NotificationEmbedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const translateInterface = await getInterfaceTranslations("interface");

  const params = await searchParams;
  const ownTitle = first(params.title);
  const ownMessage = first(params.message);
  const title = ownTitle || translateInterface("ma27c7457585c");
  const message = ownMessage || (ownTitle ? null : translateInterface("m21c953b6f840"));

  return (
    <div className="rounded-xl border border-border bg-card p-3 text-foreground">
      <div className="flex gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {ownTitle ? <StickyNote className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold">{title}</h3>
          {message ? <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{message}</p> : null}
        </div>
      </div>
    </div>
  );
}

function first(value: string | string[] | undefined): string | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text?.trim() ? text : null;
}
