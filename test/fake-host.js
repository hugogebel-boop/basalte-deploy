// Les réponses de la fausse API pour la gestion d'un projet de Déploiements au-delà de l'API de build : domaines,
// projets, gestes sur un déploiement, journal du coffre, clés. Chemins sous `/api/v1/host/projects/:project` sans ce
// préfixe (`/domains`), ou entiers hors d'un projet (`/api/v1/host/keys`). Formes reprises de
// `shared/host/build.openapi.json` du module `id` de basalte.

/** @typedef {{ method: string, path: string, body: Buffer, query: URLSearchParams }} Request */

/** Un domaine racine en attente : la preuve TXT à créer, un A faux (une ancienne adresse), un AAAA facultatif. */
export const DOMAIN = {
  id: "dom_1",
  hostname: "exemple.ch",
  status: "pending",
  redirectTo: null,
  redirectStatus: null,
  gitBranch: null,
  certificate: null,
  lastCheckedAt: null,
  apex: true,
  foreign: [{ type: "A", value: "192.0.2.10" }],
  records: [
    { type: "TXT", name: "_agenthost.exemple.ch", value: "hgdc-verification=abc123", ok: false, state: "missing" },
    { type: "A", name: "exemple.ch", value: "62.83.79.79", ok: false, state: "wrong" },
    { type: "AAAA", name: "exemple.ch", value: "2a03:4000::1", ok: false, state: "optional" },
  ],
}

/** Le même domaine, vérifié, certificat émis. */
export const VERIFIED = {
  ...DOMAIN,
  status: "verified",
  foreign: [],
  lastCheckedAt: Date.UTC(2026, 11, 1, 9),
  certificate: { status: "issued", issuer: "Let's Encrypt", expiresAt: Date.UTC(2027, 2, 1), checkedAt: Date.UTC(2026, 11, 1, 9), attempts: 1 },
  records: DOMAIN.records.map((record) => ({ ...record, ok: true, state: "ok" })),
}

/** Le `www.` d'un domaine racine, en redirection permanente vers lui. */
const WWW = {
  ...DOMAIN,
  id: "dom_2",
  hostname: "www.exemple.ch",
  apex: false,
  foreign: [],
  redirectTo: "exemple.ch",
  redirectStatus: 308,
  records: [{ type: "CNAME", name: "www.exemple.ch", value: "edge.host.hgdc.ch", ok: false, state: "missing" }],
}

/** Les réglages d'un projet, comme les rend `GET /api/v1/host/projects/{project}`. */
export const SETTINGS = { id: "prj_1", name: "site", slug: "site", framework: null, rootDirectory: null, installCommand: null, buildCommand: null, outputDirectory: null, nodeVersion: "24.x", productionBranch: "main" }

/** Une version de production prête, comme un élément de `GET …/rollback-targets`. */
const STATE = { id: "dpl_1", url: "https://site.hgdc.cloud", target: "production", status: "ready", done: true, createdAt: 1, readyAt: 2, errorMessage: null, production: false, branch: "main", commitSha: null }

/**
 * Les clés de l'organisation : celle des tests (`test-key`, aperçu `test-…-key` des anciennes clés), et une clé de dépôt.
 * Une clé du kit a pour aperçu `hgdc_host_…` et ses quatre derniers caractères.
 */
const KEYS = [
  { id: "key_cli", createdAt: 1, name: "CLI basalte", prefix: "test-…-key", createdBy: "anne@exemple.ch", lastUsedAt: Date.UTC(2026, 11, 1), scopes: ["host:write"], expiresAt: null, projectSlug: null, legacy: true, status: "active" },
  { id: "key_repo", createdAt: 1, name: "GitHub site", prefix: "hgdc_host_…9Qa1", createdBy: "anne@exemple.ch", lastUsedAt: null, scopes: ["host:deploy", "host:env_read"], expiresAt: null, projectSlug: "site", legacy: false, status: "active" },
]

const bodyOf = (/** @type {Request} */ req) => JSON.parse(req.body.toString() || "{}")
const ok = (/** @type {unknown} */ json) => ({ json })
const isDomain = (/** @type {string} */ ref) => ref === "exemple.ch" || ref === "dom_1"

/** @type {[RegExp, string, (req: Request, match: RegExpExecArray) => { status?: number, json: unknown } | undefined][]} */
const ROUTES = [
  [/^\/domains$/, "GET", () => ok({ data: [DOMAIN, WWW] })],
  [
    /^\/domains$/,
    "POST",
    (req) => {
      const { hostname, withWww, ...target } = bodyOf(req)
      const added = { ...DOMAIN, ...target, hostname }
      return ok({ data: withWww ? [added, { ...WWW, hostname: `www.${hostname}`, redirectTo: hostname }] : [added] })
    },
  ],
  [/^\/domains\/([^/]+)$/, "GET", (_, [, ref = ""]) => (isDomain(decodeURIComponent(ref)) ? ok(DOMAIN) : undefined)],
  [
    /^\/domains\/([^/]+)$/,
    "PATCH",
    (req, [, ref = ""]) => {
      if (!isDomain(decodeURIComponent(ref))) return undefined
      const { redirectTo = null, redirectStatus, gitBranch = null } = bodyOf(req)
      return ok({ ...DOMAIN, redirectTo, redirectStatus: redirectTo ? (redirectStatus ?? 308) : null, gitBranch: redirectTo ? null : gitBranch })
    },
  ],
  [/^\/domains\/([^/]+)$/, "DELETE", (_, [, ref = ""]) => (isDomain(decodeURIComponent(ref)) ? ok({ id: "dom_1", deleted: true }) : undefined)],
  [/^\/domains\/([^/]+)\/check$/, "POST", (_, [, ref = ""]) => (isDomain(decodeURIComponent(ref)) ? ok(DOMAIN) : undefined)],
  [
    /^\/api\/v1\/host\/projects$/,
    "POST",
    (req) => {
      const body = bodyOf(req)
      const slug = String(body.name).toLowerCase().replace(/[^a-z0-9]+/g, "-")
      return ok({ ...SETTINGS, ...body, id: "prj_2", slug, productionBranch: null })
    },
  ],
  [/^$/, "PATCH", (req) => ok({ ...SETTINGS, ...bodyOf(req) })],
  [/^\/api\/v1\/host\/keys$/, "GET", () => ok({ data: KEYS })],
  [/^\/api\/v1\/host\/keys\/(key_\w+)$/, "DELETE", (_, [, id = ""]) => (KEYS.some((k) => k.id === id) ? ok({ id, revoked: true }) : undefined)],
  [/^\/env\/audit$/, "GET", () => ok({ data: [{ id: "aud_1", at: Date.UTC(2026, 10, 30, 10), action: "update", key: "API_KEY", detail: "production", actor: "anne@exemple.ch" }, { id: "aud_2", at: Date.UTC(2026, 10, 29, 8), action: "create", key: "SITE_URL", detail: null, actor: "CLI basalte" }] })],
  [/^\/rollback-targets$/, "GET", () => ok({ data: [{ ...STATE, id: "dpl_1", production: true }, { ...STATE, id: "dpl_0", createdAt: 0 }, { ...STATE, id: "dpl_00", createdAt: 0 }] })],
  [/^\/deployments\/dpl_1\/cancel$/, "POST", () => ok({ ...STATE, id: "dpl_1", target: "preview", status: "canceled" })],
  [/^\/deployments\/dpl_1\/redeploy$/, "POST", () => ok({ kind: "deployment", deployment: { ...STATE, id: "dpl_2", url: "https://site-2.hgdc.cloud", target: "preview", status: "queued", done: false, readyAt: null } })],
  [/^\/deployments\/dpl_git\/redeploy$/, "POST", () => ok({ kind: "dispatched", deployment: null })],
  [/^\/deployments\/dpl_old$/, "DELETE", () => ok({ id: "dpl_old", deleted: true })],
  [
    /^$/,
    "DELETE",
    (req) =>
      req.query.get("confirm") === "site"
        ? ok({ id: "prj_1", deleted: true })
        : { status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Corps de la requête refusé.", errors: { confirm: "Recopie le slug du projet." } } },
  ],
]

/** La réponse d'une route de gestion de Déploiements, ou `undefined`. @param {Request} req */
export function hostAnswer(req) {
  for (const [pattern, method, answer] of ROUTES) {
    const match = pattern.exec(req.path)
    if (match && method === req.method) return answer(req, match)
  }
  return undefined
}
