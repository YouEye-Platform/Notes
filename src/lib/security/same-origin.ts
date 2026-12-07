/**
 * Whether a request that changes something comes from the app's own origin.
 *
 * Every app on a YouEye box lives under the same domain (notes.<domain>,
 * wiki.<domain>, …), so the apps are same-site with each other and SameSite
 * cookies alone would let a page in any of them post here with the person's
 * cookie. `Origin` must equal the scheme the reverse proxy reports
 * (`X-Forwarded-Proto`, else the request's own) with the Host as sent.
 *
 * Without `Origin`, `Sec-Fetch-Site` decides: same-origin or none passes, and
 * so does a request with neither header. That is not a browser (which carries
 * no person's cookie): server calls such as YouEye ID's back-channel logout,
 * another app's inter-app request or the gateway need no exemption.
 */
export interface OriginRequest {
  headers: { get(name: string): string | null };
  nextUrl: { protocol: string };
}

export function isSameOriginRequest(request: OriginRequest): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) {
    const site = request.headers.get("sec-fetch-site");
    return site === null || site === "same-origin" || site === "none";
  }
  const host = request.headers.get("host");
  if (!host) return false;
  const protocol = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim()
    || request.nextUrl.protocol.replace(":", "");
  return origin === `${protocol}://${host}`;
}

/** Methods that change something: only these are checked. */
export const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
