// Les réponses de la fausse API pour Statistiques, Documentation, l'organisation et la facturation, chemins entiers
// (`/api/v1/analytics/…`, `/api/v1/docs/…`, `/api/v1/org/…`). Formes reprises du serveur (module `id` de basalte) :
// `shared/analytics/apiSchemas.ts` et `schemas.ts` (`Dashboard`), `shared/docs/apiSchemas.ts`, `convex/org/keyReads.ts`,
// `convex/billing/keyReads.ts` et les vues de `shared/billing/`, exemples de leurs `keyApi.test.ts`.

/** @typedef {{ method: string, path: string, query: URLSearchParams, body: Buffer }} Request */
/** @typedef {{ status?: number, json?: unknown, bytes?: Buffer, headers?: Record<string, string> }} Answer */

export const SITE = {
  id: "site_1",
  name: "Boulangerie",
  domain: "boulangerie.ch",
  aliases: ["www.boulangerie.ch"],
  public_id: "pub_1",
  engine: "ready",
  retention_months: 25,
  ignore_privacy_signals: false,
  collect_page_titles: true,
  timezone: "Europe/Zurich",
  first_event_at: "2026-10-01T08:00:00.000Z",
  last_event_at: "2026-11-30T09:00:00.000Z",
  created_at: "2026-10-01T07:00:00.000Z",
}
export const SNIPPET = '<script defer src="https://collect.hgdc.ch/s.js" data-site="pub_1"></script>'
const SITE_DETAIL = { ...SITE, snippet: SNIPPET }

const metrics = (/** @type {number} */ f) => ({ visitors: 1250 * f, visits: 1500 * f, pageviews: 4321 * f, bounceRate: 42 * f, visitDuration: 65 * f })
const row = (/** @type {string} */ key, /** @type {string} */ label, /** @type {number} */ value, /** @type {number} */ share) => ({ key, label, value, share })
/** Un tableau de bord (`Dashboard` de `shared/analytics/schemas.ts`), sans comparaison. */
export const DASHBOARD = {
  site: { name: "Boulangerie", domain: "boulangerie.ch" },
  period: { label: "30 derniers jours", from: "2026-11-01", to: "2026-11-30", unit: "day" },
  summary: metrics(1),
  previous: null,
  deltas: null,
  chart: { buckets: [{ key: "2026-11-01", label: "1 nov." }], timestamps: [1793487600000], visitors: [40], pageviews: [140], previousVisitors: null, previousPageviews: null, lastIsPartial: true },
  breakdowns: {
    pages: [row("/", "/", 800, 0.64), row("/contact", "/contact", 120, 0.096)],
    entries: [],
    exits: [],
    sources: [row("", "Accès direct", 700, 0.56), row("google.com", "google.com", 400, 0.32)],
    campaigns: [],
    countries: [row("CH", "Suisse", 1100, 0.88)],
    devices: [row("mobile", "Téléphone", 700, 0.56)],
    browsers: [],
    systems: [],
    events: [],
  },
  goals: [],
  active: 3,
  generatedAt: 1793487600000,
}
const delta = (/** @type {number | null} */ percent, /** @type {"up" | "down" | "flat"} */ direction, favorable = true) => ({ percent, direction, favorable })
/** Le même, comparé à la période précédente. */
export const COMPARED = {
  ...DASHBOARD,
  previous: { visitors: 1000, visits: 1500, pageviews: 0, bounceRate: 50, visitDuration: 60 },
  deltas: { visitors: delta(25, "up"), visits: delta(0, "flat"), pageviews: delta(null, "up"), bounceRate: delta(-16, "down"), visitDuration: delta(8, "up") },
}
/** L'export CSV de la console : BOM, `;`, CRLF, accents (`toCsv` de `shared/analytics/csv.ts`). */
export const CSV = Buffer.from("﻿Statistiques;;\r\nSite;boulangerie.ch;\r\nEntrées;Visiteurs;\r\n/;800;\r\n", "utf8")

export const DOC = {
  id: "doc_1",
  name: "Aide",
  site_url: "https://aide.acme.ch",
  extra_origins: [],
  host_alias: null,
  repository: "acme/aide",
  linked_to_host: false,
  core_project_id: null,
  last_publication: { status: "ok", at: "2026-11-30T09:00:00.000Z", built_at: null, pages: 42, message: null },
  theme: null,
  onboarding: { done: ["identify", "configure"], completed_at: null },
  created_at: "2026-11-01T10:00:00.000Z",
}
const DOC_DETAIL = { ...DOC, syncing: false }
export const PUBLICATION = { id: "pub_1", created_at: "2026-11-29T09:00:00.000Z", trigger: "manual", status: "ok", finished_at: "2026-11-29T09:01:00.000Z", built_at: null, pages: 42, chunks_added: 10, chunks_removed: 2, embedded: true, message: null }
const FEEDBACK = { id: "fb_1", page: "/demarrer", kind: "page", helpful: false, comment: "Il manque un exemple.", code: null, created_at: "2026-11-30T08:00:00.000Z" }
/** Le tableau des retours de la console (`FeedbackSummary` de `shared/docs/schemas.ts`, en camelCase). */
const SUMMARY = {
  total: 10,
  yes: 7,
  capped: false,
  pages: [{ page: "/demarrer", title: "Démarrer", yes: 3, no: 2, last: 1796022000000 }],
  comments: [{ page: "/demarrer", title: "Démarrer", comment: "Il manque un exemple.", at: 1796022000000 }],
  codeReports: [{ page: "/api", title: null, comment: "La commande a changé.", code: "npx basalte", at: 1796022000000 }],
}

const invalid = (/** @type {Record<string, string>} */ errors) => ({
  status: 422,
  json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Corps refusé.", errors },
})
const bodyOf = (/** @type {Request} */ req) => JSON.parse(req.body.toString() || "{}")

/** @type {Record<string, (req: Request) => Answer>} */
const ROUTES = {
  "GET /api/v1/analytics/sites": () => ({ json: { data: [SITE], has_more: true, next_cursor: "c2" } }),
  "POST /api/v1/analytics/sites": (req) => ({ json: { ...SITE_DETAIL, id: "site_2", domain: bodyOf(req).domain, engine: "pending", last_event_at: null } }),
  "GET /api/v1/analytics/sites/site_1": () => ({ json: SITE_DETAIL }),
  "PATCH /api/v1/analytics/sites/site_1": (req) => ({ json: { ...SITE_DETAIL, ...bodyOf(req) } }),
  "DELETE /api/v1/analytics/sites/site_1": (req) =>
    req.query.get("confirm") === "boulangerie.ch" ? { json: { id: "site_1", deleted: true } } : invalid({ confirm: "Saisis le domaine exact pour confirmer." }),
  "POST /api/v1/analytics/sites/site_1/retry": () => ({ json: { ...SITE_DETAIL, engine: "pending" } }),
  "GET /api/v1/analytics/sites/site_1/snippet": () => ({ json: { public_id: "pub_1", snippet: SNIPPET } }),
  "GET /api/v1/analytics/sites/site_1/report": (req) => ({ json: req.query.get("comparer") === "true" ? COMPARED : DASHBOARD }),
  "GET /api/v1/analytics/sites/site_1/realtime": () => ({ json: { active: 3, at: "2026-11-30T09:00:00.000Z" } }),
  "GET /api/v1/analytics/sites/site_1/export.csv": () => ({
    bytes: CSV,
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="boulangerie.ch-30j.csv"' },
  }),
  "GET /api/v1/docs/projects": () => ({ json: { data: [DOC], has_more: false, next_cursor: null } }),
  "POST /api/v1/docs/projects": (req) => ({ json: { ...DOC_DETAIL, id: "doc_2", name: bodyOf(req).name, site_url: bodyOf(req).site_url, last_publication: null } }),
  "GET /api/v1/docs/projects/doc_1": () => ({ json: DOC_DETAIL }),
  "PATCH /api/v1/docs/projects/doc_1": (req) => ({ json: { ...DOC_DETAIL, ...bodyOf(req) } }),
  "DELETE /api/v1/docs/projects/doc_1": (req) =>
    req.query.get("confirm") === "Aide" ? { json: { id: "doc_1", deleted: true } } : invalid({ confirm: "Le nom saisi ne correspond pas." }),
  "POST /api/v1/docs/projects/doc_1/sync": () => ({ json: { id: "pub_2", status: "running" } }),
  "GET /api/v1/docs/projects/doc_1/publications": () => ({ json: { data: [{ ...PUBLICATION, id: "pub_2", created_at: "2026-11-30T09:00:00.000Z", pages: 43 }, PUBLICATION], has_more: true, next_cursor: "c2" } }),
  "GET /api/v1/docs/projects/doc_1/feedback": () => ({ json: { data: [FEEDBACK], has_more: true, next_cursor: "c2" } }),
  "GET /api/v1/docs/projects/doc_1/feedback/summary": () => ({ json: SUMMARY }),
  "POST /api/v1/docs/projects/doc_1/onboarding/steps": (req) => ({ json: { ...DOC_DETAIL, onboarding: { done: [...DOC.onboarding.done, bodyOf(req).step], completed_at: null } } }),
  "POST /api/v1/docs/projects/doc_1/onboarding/finish": () => ({ json: { ...DOC_DETAIL, onboarding: { done: ["identify", "configure", "content", "preview", "publish"], completed_at: "2026-11-30T10:00:00.000Z" } } }),
}

/** La réponse d'une route, ou `undefined` (404). @param {Request} req */
export const orgAnswer = (req) => ROUTES[`${req.method} ${req.path}`]?.(req)
