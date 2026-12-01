// La personne d'un jeton personnel : `GET /api/v1/me` (route : `convex/device/api.ts` du module `id`). Elle rend la
// personne, son jeton (masqué) et ses organisations avec son rôle. Sert à `basalte login`, `whoami`, `orgs`, `switch`.

import { createHttp } from "./api.js"

/**
 * @typedef {{ id: string, slug: string, name: string, role: string, admin: boolean }} MyOrganization
 * @typedef {{ user: { id: string, name: string, email: string, staff: boolean },
 *   token: { name: string, preview: string, expires_at: string }, organizations: MyOrganization[] }} Me
 */

/**
 * @param {{ api: string, token: string, trace?: (line: string) => void }} options
 * @returns {Promise<Me>}
 */
export async function fetchMe({ api, token, trace }) {
  const call = createHttp({ token, api, userAgent: "basalte", base: "/api/v1", ...(trace ? { trace } : {}) })
  return /** @type {Me} */ (await call("/me"))
}
