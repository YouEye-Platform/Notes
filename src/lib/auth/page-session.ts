import { cache } from "react";
import { getSession } from "./session";

/**
 * The signed-in person for one page render. The root layout and the app pages' layout both need it: they share one
 * session check (one question to YouEye ID) per request instead of asking twice.
 */
export const getPageSession = cache((appId?: string) => getSession(appId));
