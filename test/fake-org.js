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

/** Une adresse de membre : une donnée personnelle, absente de `--debug`. */
export const MEMBER_EMAIL = "mia@exemple.ch"
export const ORG = { id: "org_1", name: "Acme", slug: "acme", ide: "CHE-123.456.789", verified: true, member_count: 2, project_count: 1 }
// Sans `user_id` ni `actor_id` : le serveur ne rend plus d'identifiant interne d'une personne.
const MEMBERS = { data: [{ name: "Ada", email: "ada@exemple.ch", role: "owner" }, { name: "Mia", email: MEMBER_EMAIL, role: "member" }] }
const ORG_PROJECTS = { data: [{ id: "cp_1", slug: "site", name: "Site", kind: "website", modules: ["host", "analytics"] }] }
const ACTIVITY = { data: [{ id: "act_1", kind: "invitation.sent", at: "2026-11-30T09:00:00.000Z", actor_name: "Ada", target: MEMBER_EMAIL, role: "member", user_agent: null, test_account: false }], has_more: true, next_cursor: "c2" }
export const INVOICE = { id: "inv_1", status: "published", number: "HGDC-2026-001", totalCents: 100000, dueAt: 1796022000000, publishedAt: 1793430000000, paidAt: null, hasPdf: true, fromSchedule: false, scheduleId: null }
const INVOICE_DETAIL = {
  ...INVOICE,
  lines: [{ label: "Hébergement", detail: "décembre", quantity: 1, unit: "mois", unitPriceCents: 120000 }],
  deposits: [{ label: "Acompte d'octobre", amountCents: 20000 }],
  note: null,
  subject: "Hébergement",
  reference: null,
  period: "Décembre 2026",
  cancelledAt: null,
}
/** Les octets d'un PDF, rendus tels quels (`keyInvoicePdf` de `convex/billing/downloads.ts`). */
export const PDF = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a])
const CONTRACT = { id: "ctr_1", title: "Contrat de service", status: "awaiting_signature", signerName: "Ada", requestedAt: 1793430000000, signedAt: null }
const BILLING_FILE = { id: "fil_1", name: "../offre 2026.pdf", contentType: "application/pdf", size: 20480, byStaff: true, createdAt: 1793430000000 }
const PROFILE = {
  address: { name: "Acme SA", street: "Rue du Lac", number: "12", extra: "", postalCode: "1110", locality: "Morges", country: "CH" },
  email: "compta@acme.ch",
  contactName: "Ada",
  uid: "CHE-123.456.789",
  updatedAt: 1793430000000,
}
const SCHEDULE = { id: "sch_1", subject: "Hébergement", cadenceMonths: 1, issueDay: 1, totalCents: 120000, state: "active", nextIssueAt: 1796022000000, endMonth: null }
/** La clé de l'appel vue par `GET /api/v1/whoami` (`convex/org/whoami.ts`). */
export const WHOAMI = {
  module: "host",
  organization: { id: "org_1", name: "Acme SA" },
  key: { name: "Poste de travail", preview: "test-…-key" },
  scopes: ["host.admin", "org.read", "billing.read"],
  org_reads: true,
  billing_reads: true,
  project: null,
  expires_at: null,
}
/** Une clé de Statistiques ou de Documentation (`ModuleKeyList` de `shared/core/moduleKeys.ts`). */
const MODULE_KEY = {
  id: "key_1",
  name: "Tableau de bord",
  preview: "test-…-key",
  access: "write",
  createdAt: 1793430000000,
  createdBy: "Ada",
  orgReads: ["org.read", "billing.read"],
  expiresAt: null,
  lastUsedAt: 1793487600000,
  status: "active",
}
const pdf = (/** @type {Buffer} */ bytes, /** @type {string} */ type, /** @type {string} */ name) => ({
  bytes,
  headers: { "content-type": type, "content-disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}` },
})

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
  "GET /api/v1/org": () => ({ json: ORG }),
  "GET /api/v1/org/members": () => ({ json: MEMBERS }),
  "GET /api/v1/org/projects": () => ({ json: ORG_PROJECTS }),
  "GET /api/v1/org/activity": () => ({ json: ACTIVITY }),
  "GET /api/v1/org/billing/invoices": () => ({ json: { data: [INVOICE], has_more: false, next_cursor: null } }),
  "GET /api/v1/org/billing/invoices/inv_1": () => ({ json: INVOICE_DETAIL }),
  "GET /api/v1/org/billing/invoices/inv_1/pdf": () => pdf(PDF, "application/pdf", "hgdc-2026-001.pdf"),
  "GET /api/v1/org/billing/contracts": () => ({ json: { data: [CONTRACT], has_more: false, next_cursor: null } }),
  "GET /api/v1/org/billing/contracts/ctr_1": () => ({
    json: { contract: { ...CONTRACT, originalSha256: "a".repeat(64), signedSha256: null }, events: [{ kind: "requested", at: 1793430000000, who: "Équipe HGDC" }] },
  }),
  // `copy` est obligatoire (422 sans) ; la copie signée n'existe pas encore (404), comme pour un contrat à signer.
  "GET /api/v1/org/billing/contracts/ctr_1/pdf": (req) => {
    const copy = req.query.get("copy")
    if (copy === "original") return pdf(PDF, "application/pdf", "Contrat de service.pdf")
    if (copy === "signed") return { status: 404, json: { title: "Introuvable", status: 404, detail: "Ce document n'existe pas encore." } }
    return invalid({ copy: "Choisis original ou signed." })
  },
  "GET /api/v1/whoami": () => ({ json: WHOAMI }),
  "GET /api/v1/analytics/keys": () => ({ json: { data: [MODULE_KEY] } }),
  "GET /api/v1/docs/keys": () => ({ json: { data: [{ ...MODULE_KEY, orgReads: [], access: "sync" }] } }),
  "GET /api/v1/org/billing/files": () => ({ json: { data: [BILLING_FILE], has_more: false, next_cursor: null } }),
  "GET /api/v1/org/billing/files/fil_1/content": () => pdf(PDF, "application/pdf", BILLING_FILE.name),
  "GET /api/v1/org/billing/profile": () => ({ json: { profile: PROFILE } }),
  "GET /api/v1/org/billing/schedules": () => ({ json: { data: [SCHEDULE] } }),
}

/** La réponse d'une route, ou `undefined` (404). @param {Request} req */
export const orgAnswer = (req) => ROUTES[`${req.method} ${req.path}`]?.(req)
