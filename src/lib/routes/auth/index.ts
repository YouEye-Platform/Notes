/**
 * @youeye/canvas/routes/auth — SSO route handlers
 *
 * Usage in your app:
 *   // src/app/api/auth/sso/route.ts
 *   export { GET } from "@youeye/canvas/routes/auth";
 *
 *   // src/app/api/auth/callback/route.ts
 *   export { GET } from "@youeye/canvas/routes/auth/callback";
 *
 * OR use the factory functions for customization:
 *   import { createSSOHandler, createCallbackHandler, createLogoutHandler } from "@youeye/canvas/routes/auth";
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { decodeJwt } from "jose";
import {
  getOAuthConfig,
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchUserInfo,
  generateOAuthState,
} from "../../auth/identity";
import { checkIdentitySession, createSession, sessionCookieName, verifySession } from "../../auth/session";
import { isYouEyeAdmin } from "../../auth/admin";

interface AuthRouteConfig {
  /** App ID, e.g. "ye-cinema" */
  appId: string;
  /** Env var name for the external URL, e.g. "CINEMA_EXTERNAL_URL" */
  externalUrlEnv: string;
}

function externalBaseUrl(request: NextRequest, envName: string): string {
  const configured = process.env[envName] || process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "";
  if (configured) return configured.replace(/\/$/, "");

  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") || request.nextUrl.protocol.replace(/:$/, "") || "https";
  if (host && !host.includes("0.0.0.0")) return `${proto}://${host}`;

  return `${request.nextUrl.protocol}//${request.nextUrl.host}`;
}

const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

/** The page that says the app can't sign the person in (YouEye ID refused); public, like the sign-in routes. */
export const NO_ACCESS_PATH = "/no-access";

/**
 * The ID token from sign-in, kept for one-click sign-out: YouEye ID ends the
 * session at once when the end-session request carries it as id_token_hint,
 * and asks the person first when it doesn't. Only the logout route gets it.
 */
export function idTokenCookieName(appId: string): string {
  return `${appId}-id-token`;
}
export const ID_TOKEN_COOKIE_PATH = "/api/auth/logout";
/** A token too big for a cookie is not kept; that sign-out asks first. */
const ID_TOKEN_COOKIE_MAX_VALUE = 3800;

function secureCookies(): boolean {
  return process.env.SECURE_COOKIES !== "false";
}

/**
 * Where YouEye ID sends the person after signing out: the dashboard,
 * https://<domain>/ with its trailing slash, exactly as the app's client
 * registers it. The domain is the app URL's host without its first label
 * (https://notes.example.test -> https://example.test/).
 */
export function postLogoutRedirectUri(appUrl: string): string | null {
  try {
    const host = new URL(appUrl).hostname;
    const labels = host.split(".");
    if (labels.length < 2) return null;
    return `https://${labels.slice(1).join(".")}/`;
  } catch {
    return null;
  }
}

/** The kept ID token, only when it names the session being ended (else YouEye ID would refuse it). */
function hintFor(token: string | undefined, identitySessionId: string | undefined): string | null {
  if (!token || !identitySessionId) return null;
  try {
    return decodeJwt(token).sid === identitySessionId ? token : null;
  } catch {
    return null;
  }
}

/**
 * A post-login redirect is a path on this app, such as "/embed/settings". "//host/…" and "/\host/…" name another
 * host to a browser, so they are refused: the person lands on the app's home.
 */
export function localRedirectPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

/** Creates GET /api/auth/sso handler */
export function createSSOHandler(config: AuthRouteConfig) {
  return async function GET(request: NextRequest) {
    const oauthConfig = getOAuthConfig();
    if (!oauthConfig) return NextResponse.json({ error: "SSO not configured" }, { status: 503 });

    const state = generateOAuthState();
    const externalUrl = externalBaseUrl(request, config.externalUrlEnv);
    const redirectUri = `${externalUrl}/api/auth/callback`;
    const authorizeUrl = buildAuthorizeUrl(oauthConfig, redirectUri, state);

    const response = NextResponse.redirect(authorizeUrl);
    response.cookies.set(`${config.appId}-oauth-state`, state, {
      httpOnly: true,
      secure: process.env.SECURE_COOKIES !== "false",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    });

    // Store the post-login redirect destination (e.g. /embed/settings)
    const postLoginRedirect = localRedirectPath(request.nextUrl.searchParams.get("redirect"));
    if (postLoginRedirect) {
      response.cookies.set(`${config.appId}-oauth-redirect`, postLoginRedirect, {
        httpOnly: true,
        secure: process.env.SECURE_COOKIES !== "false",
        sameSite: "lax",
        maxAge: 600,
        path: "/",
      });
    }
    return response;
  };
}

/** Creates GET /api/auth/callback handler */
export function createCallbackHandler(config: AuthRouteConfig) {
  return async function GET(request: NextRequest) {
    const { searchParams } = request.nextUrl;
    const code = searchParams.get("code");
    const state = searchParams.get("state");
    const storedState = request.cookies.get(`${config.appId}-oauth-state`)?.value;

    const externalUrl = externalBaseUrl(request, config.externalUrlEnv);
    const ssoRedirect = `${externalUrl}/api/auth/sso`;

    // YouEye ID said no: the person may not use this app (the owner took the access away or never gave it), or they
    // didn't allow it. Starting the sign-in again would only get the same answer, over and over: show why instead.
    // Only for the answer to this browser's own sign-in (its state): a link from elsewhere starts a sign-in.
    if (searchParams.has("error") && state && state === storedState) {
      const response = NextResponse.redirect(`${externalUrl}${NO_ACCESS_PATH}`);
      response.cookies.delete(`${config.appId}-oauth-state`);
      response.cookies.delete(`${config.appId}-oauth-redirect`);
      return response;
    }
    if (!code || !state || state !== storedState) return NextResponse.redirect(ssoRedirect);

    const oauthConfig = getOAuthConfig();
    if (!oauthConfig) return NextResponse.json({ error: "SSO not configured" }, { status: 503 });

    const redirectUri = `${externalUrl}/api/auth/callback`;

    const tokenData = await exchangeCodeForToken(oauthConfig, code, redirectUri);
    if (!tokenData) return NextResponse.redirect(ssoRedirect);

    const userInfo = await fetchUserInfo(oauthConfig, tokenData.access_token);
    if (!userInfo) return NextResponse.redirect(ssoRedirect);
    if (!userInfo.sid) return NextResponse.redirect(ssoRedirect);

    const isAdmin = isYouEyeAdmin(userInfo.groups);
    const sessionToken = await createSession({
      userId: userInfo.sub,
      identitySessionId: userInfo.sid,
      username: userInfo.preferred_username || userInfo.name || "user",
      name: userInfo.name || userInfo.preferred_username || "User",
      email: userInfo.email || "",
      isAdmin,
      groups: userInfo.groups || [],
    });

    // Read the post-login redirect destination (stored by SSO handler)
    const postLoginRedirect = localRedirectPath(request.cookies.get(`${config.appId}-oauth-redirect`)?.value);
    const redirectTo = `${externalUrl}${postLoginRedirect ?? "/"}`;
    const response = NextResponse.redirect(redirectTo);
    response.cookies.set(sessionCookieName(config.appId), sessionToken, {
      httpOnly: true,
      secure: secureCookies(),
      sameSite: "lax",
      maxAge: SESSION_MAX_AGE,
      path: "/",
    });
    const idTokenCookie = { name: idTokenCookieName(config.appId), httpOnly: true, secure: secureCookies(),
      sameSite: "lax" as const, path: ID_TOKEN_COOKIE_PATH };
    if (tokenData.id_token && tokenData.id_token.length <= ID_TOKEN_COOKIE_MAX_VALUE) {
      response.cookies.set({ ...idTokenCookie, value: tokenData.id_token, maxAge: SESSION_MAX_AGE });
    } else {
      response.cookies.delete(idTokenCookie);
    }
    response.cookies.delete(`${config.appId}-oauth-state`);
    response.cookies.delete(`${config.appId}-oauth-redirect`);
    return response;
  };
}

/**
 * Creates POST /api/auth/logout handler.
 *
 * Clears the app's session and answers with YouEye ID's end-session URL for the
 * page to follow: the app's own client (IDENTITY_CLIENT_ID), the dashboard as
 * post_logout_redirect_uri and, when the kept ID token names this session and
 * that session is still live, id_token_hint (no confirmation page). Ending the
 * YouEye ID session signs the person out of every app: each app checks it on
 * every request. When the YouEye ID session has already ended (a sign-out
 * elsewhere, or expiry) nothing is left to end and the page goes straight to
 * the dashboard: an older YouEye ID refuses a hint for a session it no longer
 * has. The proxy only lets same-origin posts reach this route.
 */
export function createLogoutHandler(config: AuthRouteConfig) {
  return async function POST(request: NextRequest) {
    const idTokenCookie = idTokenCookieName(config.appId);
    const sessionCookie = sessionCookieName(config.appId);
    const token = request.cookies.get(sessionCookie)?.value;
    const session = token ? await verifySession(token) : null;
    // This route is public: the proxy has not checked the identity session.
    const identity = session ? await checkIdentitySession(session) : "unknown";
    const hint = session && identity === "live"
      ? hintFor(request.cookies.get(idTokenCookie)?.value, session.identitySessionId)
      : null;

    const identityUrl = process.env.IDENTITY_URL || "";
    const clientId = process.env.IDENTITY_CLIENT_ID || "";
    const dashboardUrl = postLogoutRedirectUri(externalBaseUrl(request, config.externalUrlEnv));
    let redirect: string | null = dashboardUrl;
    if (identityUrl && clientId && identity !== "ended") {
      const endSession = new URL(`${identityUrl}/application/o/${encodeURIComponent(clientId)}/end-session/`);
      if (hint) endSession.searchParams.set("id_token_hint", hint);
      if (dashboardUrl) endSession.searchParams.set("post_logout_redirect_uri", dashboardUrl);
      redirect = endSession.toString();
    }

    const response = NextResponse.json({ ok: true, redirect });
    response.cookies.delete(sessionCookie);
    if (request.cookies.has(idTokenCookie)) {
      // delete() writes an expired cookie; it must name the path the cookie was set with.
      response.cookies.delete({ name: idTokenCookie, path: ID_TOKEN_COOKIE_PATH, httpOnly: true,
        secure: secureCookies(), sameSite: "lax" });
    }
    return response;
  };
}
