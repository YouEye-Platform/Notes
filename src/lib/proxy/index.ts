/**
 * @youeye/canvas/proxy — Next.js auth guard proxy factory
 *
 * Usage in your app's proxy.ts:
 *
 *   import { createCanvasProxy } from "@youeye/canvas/proxy";
 *   export const proxy = createCanvasProxy({
 *     appId: "ye-cinema",
 *     publicRoutes: ["/shared/", "/embed/"],
 *   });
 *   export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icons).*)"] };
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { isSameOriginRequest, UNSAFE_METHODS } from "../security/same-origin";

/** Default public routes — every Canvas app gets these for free */
const DEFAULT_PUBLIC_ROUTES = [
  "/api/auth/sso",
  "/api/auth/callback",
  "/api/auth/logout",
  "/api/auth/backchannel-logout",
  "/api/health",
  "/api/manifest",
  // The app can't sign the person in: shown without a session (sign-in callback, NO_ACCESS_PATH).
  "/no-access",
];

const STATIC_PATTERNS = ["/_next/", "/favicon.ico", "/icons/", "/sw.js", "/serwist-", "/manifest.webmanifest", "/offline"];

function externalBaseUrl(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "";
  if (configured) return configured.replace(/\/$/, "");

  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") || request.nextUrl.protocol.replace(/:$/, "") || "https";
  if (host && !host.includes("0.0.0.0")) return `${proto}://${host}`;

  return `${request.nextUrl.protocol}//${request.nextUrl.host}`;
}

interface ProxyConfig {
  /** App ID, e.g. "ye-cinema" — used to derive cookie name */
  appId: string;
  /** Additional public routes beyond platform defaults */
  publicRoutes?: string[];
}

function getJWTSecret(): Uint8Array | null {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) return null;
  return new TextEncoder().encode(secret);
}

export function createCanvasProxy(config: ProxyConfig) {
  const cookieName = config.appId.startsWith("ye-") ? `${config.appId}-session` : `ye-${config.appId}-session`;
  const publicRoutes = [...DEFAULT_PUBLIC_ROUTES, ...(config.publicRoutes ?? [])];

  return async function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl;

    // Writes only from the app's own pages, first of all (public routes such as
    // /api/auth/logout included): every app on the box is same-site with this one.
    if (UNSAFE_METHODS.has(request.method) && !isSameOriginRequest(request)) {
      return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
    }

    // Skip static resources
    if (STATIC_PATTERNS.some((p) => pathname.startsWith(p))) {
      return NextResponse.next();
    }

    // Allow public routes
    if (publicRoutes.some((r) => pathname === r || (r.endsWith("/") && pathname.startsWith(r)))) {
      return NextResponse.next();
    }

    // Check session cookie
    const sessionCookie = request.cookies.get(cookieName);

    if (!sessionCookie?.value) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      // Preserve the original URL so we can redirect back after SSO
      const returnTo = request.nextUrl.pathname + request.nextUrl.search;
      const ssoUrl = new URL(`${externalBaseUrl(request)}/api/auth/sso`);
      ssoUrl.searchParams.set("redirect", returnTo);
      return NextResponse.redirect(ssoUrl);
    }

    // Verify JWT
    const secret = getJWTSecret();
    if (!secret) {
      return NextResponse.json({ error: "Authentication unavailable" }, { status: 503 });
    }

    try {
      const { payload } = await jwtVerify(sessionCookie.value, secret);
      if (typeof payload.userId !== "string" || typeof payload.identitySessionId !== "string"
        || !Number.isSafeInteger(payload.iat) || Number(payload.iat) <= 0) {
        throw new Error("Missing identity session");
      }
      const identityBase = process.env.IDENTITY_INTERNAL_URL || process.env.IDENTITY_URL;
      const clientId = process.env.IDENTITY_CLIENT_ID;
      const clientSecret = process.env.IDENTITY_CLIENT_SECRET;
      if (!identityBase || !clientId || !clientSecret) throw new Error("Identity service is unavailable");
      const check = await fetch(`${identityBase}/identity/session/check`, {
        headers: { 'x-youeye-expected-sub': payload.userId, 'x-youeye-expected-sid': payload.identitySessionId, 'x-youeye-session-issued-at': String(payload.iat), 'x-youeye-client-id': clientId, 'x-youeye-client-secret': clientSecret },
        cache: 'no-store', signal: AbortSignal.timeout(5000),
      });
      if (check.status !== 204) throw new Error("Identity session ended");

      return NextResponse.next();
    } catch {
      const response = pathname.startsWith("/api/")
        ? NextResponse.json({ error: "Session expired" }, { status: 401 })
        : NextResponse.redirect(`${externalBaseUrl(request)}/api/auth/sso`);

      response.cookies.delete(cookieName);
      return response;
    }
  };
}

/** Standard proxy matcher config — use this in your proxy.ts export */
export const canvasProxyConfig = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons).*)"],
};
