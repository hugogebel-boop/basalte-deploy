// La clé vue par l'API : `GET /api/v1/whoami` (route : `convex/org/api.ts` du module `id`, fonction :
// `convex/org/whoami.ts`). Toute clé active de n'importe quel module y répond, pour elle-même seulement : son module,
// son organisation, ses portées, son échéance, et si `org …` et `billing …` lui répondront. Sert à `basalte whoami`
// et au choix de la clé de `org` et `billing` (`OrgCommand`).

import { ApiError, createHttp } from "./api.js"

/**
 * @typedef {{ module: string, organization: { id: string, name: string }, key: { name: string, preview: string },
 *   scopes: string[], org_reads: boolean, billing_reads: boolean, project: string | null, expires_at: string | null }} Whoami
 * @typedef {{ status: "valid", whoami: Whoami } | { status: "invalid", reason: string } | { status: "unchecked", reason: string }} KeyCheck
 */

/**
 * Éprouve une clé, en un seul appel : pas de reprise, une vérification ne doit pas faire attendre. 401 : la clé est
 * refusée (inconnue, révoquée ou échue). Toute autre réponse ou une panne : la clé n'a pas pu être vérifiée.
 * @param {{ token: string, api: string, trace: (line: string) => void }} options
 * @returns {Promise<KeyCheck>}
 */
export async function checkKey({ token, api, trace }) {
  const call = createHttp({ token, api, userAgent: "basalte", trace, base: "/api/v1", attempts: 1, timeoutMs: 10_000 })
  try {
    return { status: "valid", whoami: /** @type {Whoami} */ (await call("/whoami", { retry: "never" })) }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { status: "invalid", reason: error.message }
    return { status: "unchecked", reason: error instanceof Error ? error.message : String(error) }
  }
}
