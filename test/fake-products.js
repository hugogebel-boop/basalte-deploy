// Les réponses de la fausse API pour E-mails, Surveillance et la liste des projets de Déploiements, chemins entiers
// (`/api/v1/mail/…`, `/api/v1/status/…`). Formes reprises des schémas du serveur : `shared/mail/key.openapi.json` et
// `shared/status/apiSchemas.ts` du module `id` de basalte.

/** @typedef {{ method: string, path: string, body: Buffer }} Request */

export const EMAIL = { object: "email", id: "em_1", from: "Agence <bonjour@exemple.ch>", to: ["client@exemple.ch"], subject: "Devis", created_at: "2026-11-30T10:00:00.000Z", last_event: "delivered", scheduled_at: null }
const MONITOR = { id: "mon_1", name: "Site", kind: "http", url: "https://exemple.ch", status: "up", since: "2026-11-01T00:00:00.000Z", last_check_at: "2026-11-30T10:00:00.000Z", last_ping_at: null, last_latency_ms: 120, last_error: null, interval_seconds: 60, uptime_30d: 0.9995, tls_expires_at: null, domain_expires_at: null, channel_ids: [], external_id: null }
const MONITOR_DETAIL = { ...MONITOR, period_seconds: null, grace_seconds: null, cron: null, timezone: null, next_expected_at: null, failure_threshold: 2, recovery_threshold: 2, http: { method: "GET", expected_status: ["2xx"], keyword: null, keyword_absent: false, timeout_ms: 10000, follow_redirects: true, verify_tls: true }, domain: "exemple.ch", uptime_90d: 0.999, outages_90d: 1, recent_outages: [] }
const INCIDENT = { id: "inc_1", kind: "incident", title: "Lenteurs", status: "investigating", open: true, severity: "minor", test: false, automatic: false, page_id: "pg_1", page_name: "Statut", affected: [], hidden_affected: 0, excerpt: "Nous regardons.", created_at: "2026-11-30T09:00:00.000Z", updated_at: null, resolved_at: null, scheduled_for: null, scheduled_until: null }
const INCIDENT_DETAIL = { id: "inc_1", kind: "incident", title: "Lenteurs", status: "investigating", open: true, severity: "minor", test: false, automatic: false, merged_into: null, created_at: "2026-11-30T09:00:00.000Z", resolved_at: null, scheduled_for: null, scheduled_until: null, page: { id: "pg_1", name: "Statut", published: true }, affected: [{ component_id: "cmp_1", name: "Site", status: "degraded_performance" }], hidden_affected: 0, updates: [{ id: "upd_1", created_at: "2026-11-30T09:00:00.000Z", status: "investigating", body: "Nous regardons.", emailed: false }] }
const PAGE = { id: "pg_1", name: "Statut", url: "https://status.hgdc.ch/exemple", published: true, subscriptions_enabled: true, hidden_components: 0, components: [{ id: "cmp_1", name: "Site", group: null }] }
const PAGE_DETAIL = { id: "pg_1", name: "Statut", slug: "exemple", url: "https://status.hgdc.ch/exemple", published: true, subscriptions_enabled: true, website: null, accent_color: "#0f62fe", theme: "system", component_history: "bars_percent", incident_history_layout: "list", incident_history_days: 90, no_incident_message: null, support_url: "mailto:aide@exemple.ch", email_sender_name: null, email_reply_to: null, message_templates: [{ status: "resolved", body: "Tout est rentré dans l'ordre." }], core_project_id: null, custom_domain: { hostname: "status.exemple.ch", status: "pending" }, component_count: 2, created_at: "2026-11-01T10:00:00.000Z" }
const COMPONENT = { id: "cmp_1", name: "Site", description: null, group: "Services", position: 0, hidden: false, monitor_ids: ["mon_1"] }
const pageRecord = (/** @type {string} */ purpose, /** @type {string} */ type, /** @type {string} */ name, /** @type {string} */ fqdn, /** @type {string} */ value, status = /** @type {string | null} */ ("pending")) => ({ type, name, fqdn, value, status, purpose })
/** Le domaine propre d'une page, en attente : la preuve TXT, puis le CNAME (`domainSchema` de `apiPageSchemas.ts`). */
export const PAGE_DOMAIN = {
  available: true,
  domain: {
    hostname: "status.exemple.ch",
    status: "pending",
    added_at: "2026-11-30T10:00:00.000Z",
    last_checked_at: null,
    error: null,
    failures: 0,
    records: [
      pageRecord("verification", "TXT", "_hgdc-status.status", "_hgdc-status.status.exemple.ch", "hgdc-status-verify=abc123"),
      pageRecord("pointing", "CNAME", "status", "status.exemple.ch", "edge.host.hgdc.ch", null),
    ],
  },
}
export const PAGE_DOMAIN_VERIFIED = { ...PAGE_DOMAIN, domain: { ...PAGE_DOMAIN.domain, status: "verified", last_checked_at: "2026-11-30T10:05:00.000Z", records: PAGE_DOMAIN.domain.records.map((r) => ({ ...r, status: "verified" })) } }
/** Une adresse d'abonné : une donnée personnelle, absente de `--debug`. */
export const SUBSCRIBER_EMAIL = "lea@client.ch"
const SUBSCRIBER = { id: "sub_1", email: SUBSCRIBER_EMAIL, status: "confirmed", created_at: "2026-11-02T10:00:00.000Z", confirmed_at: "2026-11-02T10:05:00.000Z", components: null }
/** Les trois valeurs rendues une fois par Surveillance : les tests vérifient qu'elles ne sortent qu'au bon endroit. */
export const CHANNEL_SECRET = "whsec_secretducanal"
export const HOOK_URL = "https://actions.status.hgdc.ch/hooks/jetondelalerteentrante"
export const INBOUND_SECRET = "whsec_secretdelalerte"
const CHANNEL = { id: "ch_1", name: "Slack ops", kind: "slack", target: "hooks.slack.com/•••", verified: true, reminder_hours: 0, signed: false, monitor_count: 3 }
const CHANNEL_DELIVERY = { id: "dl_1", event: "monitor.down", title: "Site en panne", status: "failed", attempts: 3, created_at: "2026-11-30T09:00:00.000Z", sent_at: null, last_error: "Réponse 500" }
const INBOUND = { id: "in_1", name: "Grafana prod", status: "up", format: "generic", trial: true, signed: true, level: "degraded_performance", min_duration_seconds: 60, channel_ids: ["ch_1"] }
const INBOUND_DETAIL = { ...INBOUND, open_alerts: [{ title: "CPU haut", first_at: "2026-11-30T09:00:00.000Z", last_at: "2026-11-30T09:05:00.000Z" }], messages: [{ at: "2026-11-30T09:00:00.000Z", http_status: 202, outcome: "trial", reason: null, firing: 1, resolved: 0, titles: ["CPU haut"] }] }
const CONTACT = { object: "contact", id: "ct_1", email: "anne@exemple.ch", first_name: "Anne", last_name: "Martin", unsubscribed: false, status: "subscribed", properties: { entreprise: "Exemple" }, created_at: "2026-11-30T10:00:00.000Z" }
const LIST = { object: "list", id: "li_1", name: "Clients", contacts_count: 120, created_at: "2026-11-01T10:00:00.000Z" }
const TEMPLATE = { object: "template", id: "tp_1", name: "Bienvenue", subject: "Bienvenue {{prenom}}", preview_text: null, from: null, reply_to: null, variables: [{ key: "prenom", type: "string", fallback_value: "toi" }], created_at: "2026-11-01T10:00:00.000Z", updated_at: "2026-11-02T10:00:00.000Z" }
const BROADCAST = { object: "broadcast", id: "bc_1", name: "Lettre", from: "bonjour@exemple.ch", subject: "Nouveautés", preview_text: null, reply_to: null, list_id: "li_1", status: "draft", recipients: null, unsubscribes: 0, created_at: "2026-11-30T10:00:00.000Z", scheduled_at: null, error: null, sent_at: null }
const WEBHOOK = { object: "webhook", id: "wh_1", created_at: "2026-11-30T10:00:00.000Z", status: "enabled", endpoint: "https://exemple.ch/hooks", events: ["email.bounced", "email.complained"], description: null, form_ids: [], signing_secret_last4: "c0de" }

const record = (/** @type {string} */ purpose, /** @type {string} */ type, /** @type {string} */ name, /** @type {string} */ value, status = "pending", required = true, priority = /** @type {number | null} */ (null)) => ({ purpose, type, name, value, priority, required, status })
/** Un domaine d'envoi en attente : un enregistrement posé, un en erreur (`domainView` de `shared/mail/schemas/api.ts`). */
export const MAIL_DOMAIN = {
  object: "domain",
  id: "md_1",
  name: "envoi.exemple.ch",
  status: "pending",
  records: [
    record("ownership", "TXT", "_amazonses.envoi.exemple.ch", "abc123"),
    record("dkim", "CNAME", "k1._domainkey.envoi.exemple.ch", "k1.dkim.amazonses.com", "verified"),
    record("mx", "MX", "bounce.envoi.exemple.ch", "feedback-smtp.eu-central-2.amazonses.com", "pending", true, 10),
    record("dmarc", "TXT", "_dmarc.envoi.exemple.ch", "v=DMARC1; p=none;", "error", false),
  ],
  provider: null,
  project_id: null,
  test_mode: false,
  error: null,
  created_at: "2026-11-30T10:00:00.000Z",
  last_checked_at: "2026-11-30T10:05:00.000Z",
  verified_at: null,
}
export const MAIL_VERIFIED = { ...MAIL_DOMAIN, status: "verified", records: MAIL_DOMAIN.records.map((r) => ({ ...r, status: "verified" })), verified_at: "2026-11-30T10:10:00.000Z" }
const DELIVERY = { object: "webhook_delivery", id: "wd_1", event: "email.bounced", status: "failed", attempts: 3, response_status: 500, error: "Réponse 500", last_attempt_at: "2026-11-30T10:00:00.000Z", next_attempt_at: null, created_at: "2026-11-30T09:00:00.000Z" }
const ACCOUNT = {
  object: "account",
  brand_name: "Exemple",
  review: "approved",
  quota: { daily_limit: 1000, used_today: 120, max_daily_limit: 50000 },
  paused: { transactional: false, marketing: true },
  quota_request: { status: "pending", requested: 5000, granted: null, note: null, created_at: "2026-11-29T10:00:00.000Z" },
  retention: { body_days: 30, response_days: null, auto_delete: false, auto_delete_from: null },
}
const MAIL_KEY = { object: "api_key", id: "mk_1", name: "Site", preview: "hgdc_mail_…abcd", permission: "sending_access", domain_id: "md_1", domain_name: "envoi.exemple.ch", created_by: "Anne", created_at: "2026-11-01T10:00:00.000Z", last_used_at: "2026-11-30T10:00:00.000Z", expires_at: null }

/** Le secret de signature et l'adresse de ping, rendus une fois : les tests vérifient qu'ils ne sortent qu'au bon endroit. */
export const SIGNING_SECRET = "whsec_fauxsecretdesignature"
export const PING_URL = "https://actions.status.hgdc.ch/ping/jetonsecretdeping"

/** Un refus de corps comme le rend le socle : 422, un message par champ (`fieldErrors` de `shared/core/errors.ts`). */
const invalid = (/** @type {Record<string, string>} */ errors) => ({ status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Corps de la requête refusé.", errors } })
const page = (/** @type {unknown} */ item, list = false) => ({ json: { ...(list ? { object: "list" } : {}), data: [item], has_more: true, next_cursor: "c2" } })
const ok = (/** @type {unknown} */ json) => ({ json })
const bodyOf = (/** @type {Request} */ req) => JSON.parse(req.body.toString() || "{}")

/** @type {Record<string, (req: Request) => { status?: number, json: unknown }>} */
const ROUTES = {
  "POST /api/v1/mail/emails": (req) => {
    const body = bodyOf(req)
    // Comme `sendSchema` : un modèle remplace le contenu et donne l'expéditeur et l'objet.
    const good = body.to?.length && (body.template ? !(body.text || body.html) : body.from && body.subject && (body.text || body.html))
    return good ? ok({ id: "em_1" }) : { status: 422, json: { title: "Invalide", status: 422, detail: "Corps incomplet." } }
  },
  "GET /api/v1/mail/emails": () => page(EMAIL, true),
  "GET /api/v1/mail/emails/em_1": () => ok({ ...EMAIL, html: "<p>Bonjour</p>", text: "Bonjour" }),
  "POST /api/v1/mail/emails/batch": (req) => ok({ data: bodyOf(req).emails.map((/** @type {unknown} */ _, /** @type {number} */ i) => ({ id: `em_${i + 1}` })) }),
  "PATCH /api/v1/mail/emails/em_1": () => ok({ object: "email", id: "em_1" }),
  "POST /api/v1/mail/emails/em_1/cancel": () => ok({ object: "email", id: "em_1" }),
  "GET /api/v1/mail/contacts": () => page(CONTACT, true),
  "POST /api/v1/mail/contacts": (req) => (bodyOf(req).email ? ok({ object: "contact", id: "ct_1" }) : invalid({ email: "Adresse e-mail obligatoire." })),
  "GET /api/v1/mail/contacts/ct_1": () => ok(CONTACT),
  "PATCH /api/v1/mail/contacts/ct_1": () => ok({ object: "contact", id: "ct_1" }),
  "DELETE /api/v1/mail/contacts/ct_1": () => ok({ object: "contact", id: "ct_1", deleted: true }),
  "GET /api/v1/mail/lists": () => page(LIST, true),
  "POST /api/v1/mail/lists": (req) => ok({ object: "list", id: "li_2", name: bodyOf(req).name }),
  "GET /api/v1/mail/templates": () => page(TEMPLATE, true),
  "GET /api/v1/mail/templates/tp_1": () => ok({ ...TEMPLATE, html: "<p>Bonjour</p>", text: "Bonjour {{prenom}}" }),
  "GET /api/v1/mail/broadcasts": () => page(BROADCAST, true),
  "POST /api/v1/mail/broadcasts": () => ok({ object: "broadcast", id: "bc_1" }),
  "GET /api/v1/mail/broadcasts/bc_1": () => ok(BROADCAST),
  "POST /api/v1/mail/broadcasts/bc_1/send": () => ok({ object: "broadcast", id: "bc_1" }),
  "POST /api/v1/mail/broadcasts/bc_1/cancel": () => ok({ object: "broadcast", id: "bc_1" }),
  "GET /api/v1/mail/webhooks": () => ok({ object: "list", has_more: false, data: [WEBHOOK] }),
  "POST /api/v1/mail/webhooks": (req) => (bodyOf(req).events?.length ? ok({ object: "webhook", id: "wh_1", signing_secret: SIGNING_SECRET }) : invalid({ events: "Au moins un événement." })),
  "GET /api/v1/mail/webhooks/wh_1": () => ok(WEBHOOK),
  "PATCH /api/v1/mail/webhooks/wh_1": () => ok({ object: "webhook", id: "wh_1" }),
  "DELETE /api/v1/mail/webhooks/wh_1": () => ok({ object: "webhook", id: "wh_1", deleted: true }),
  "GET /api/v1/mail/webhooks/wh_1/deliveries": () => page(DELIVERY, true),
  "GET /api/v1/mail/domains": () => ok({ object: "list", has_more: false, data: [MAIL_DOMAIN] }),
  "POST /api/v1/mail/domains": (req) => ok({ ...MAIL_DOMAIN, name: bodyOf(req).name }),
  "GET /api/v1/mail/domains/envoi.exemple.ch": () => ok(MAIL_DOMAIN),
  "GET /api/v1/mail/domains/md_1": () => ok(MAIL_DOMAIN),
  "POST /api/v1/mail/domains/envoi.exemple.ch/verify": () => ok(MAIL_DOMAIN),
  "DELETE /api/v1/mail/domains/envoi.exemple.ch": () => ok({ object: "domain", id: "md_1", deleted: true }),
  "POST /api/v1/mail/contacts/import": (req) => {
    const { contacts } = bodyOf(req)
    return contacts.length > 500 ? invalid({ contacts: "500 contacts au plus." }) : ok({ object: "import", imported: contacts.length, created: contacts.length - 1, skipped: 0 })
  },
  "GET /api/v1/mail/contacts/fields": () => ok({ object: "list", has_more: false, data: [{ key: "entreprise" }, { key: "ville" }] }),
  "DELETE /api/v1/mail/lists/li_1": () => ok({ object: "list", id: "li_1", deleted: true }),
  "PATCH /api/v1/mail/broadcasts/bc_1": (req) => ok({ ...BROADCAST, ...bodyOf(req) }),
  "DELETE /api/v1/mail/broadcasts/bc_1": () => ok({ object: "broadcast", id: "bc_1", deleted: true }),
  "POST /api/v1/mail/broadcasts/bc_1/duplicate": () => ok({ ...BROADCAST, id: "bc_2", name: "Lettre (copie)" }),
  "POST /api/v1/mail/broadcasts/bc_1/test": () => ok({ object: "broadcast_test", id: "bc_1", sent: 1 }),
  "GET /api/v1/mail/account": () => ok(ACCOUNT),
  "GET /api/v1/mail/keys": () => ok({ object: "list", has_more: false, data: [MAIL_KEY] }),
  "GET /api/v1/status/monitors": () => page(MONITOR),
  "POST /api/v1/status/monitors": (req) => {
    const body = bodyOf(req)
    if (Boolean(body.url) === Boolean(body.heartbeat)) return invalid({ "": "Donner soit `url` (HTTP), soit `heartbeat`.", name: "Too small: expected string to have >=1 characters" })
    return ok({ id: "mon_2", message: "Moniteur créé.", ...(body.heartbeat ? { ping_url: PING_URL } : {}) })
  },
  "GET /api/v1/status/monitors/mon_1": () => ok(MONITOR_DETAIL),
  "PATCH /api/v1/status/monitors/mon_1": () => ok({ id: "mon_1", message: "Moniteur mis à jour." }),
  "DELETE /api/v1/status/monitors/mon_1": () => ok({ id: "mon_1", message: "Moniteur supprimé." }),
  "POST /api/v1/status/monitors/mon_1/pause": () => ok({ id: "mon_1", message: "Moniteur en pause." }),
  "POST /api/v1/status/monitors/mon_1/resume": () => ok({ id: "mon_1", message: "Surveillance reprise." }),
  "GET /api/v1/status/pages": () => ok({ data: [PAGE] }),
  "GET /api/v1/status/incidents": () => page(INCIDENT),
  "GET /api/v1/status/incidents/inc_1": () => ok(INCIDENT_DETAIL),
  "POST /api/v1/status/incidents": () => ok({ id: "inc_2", message: "Incident déclaré." }),
  "POST /api/v1/status/incidents/inc_1/updates": () => ok({ id: "inc_1", message: "Mise à jour publiée." }),
  "POST /api/v1/status/incidents/inc_1/resolve": () => ok({ id: "inc_1", message: "Incident résolu." }),
  "GET /api/v1/status/maintenances": () => page({ ...INCIDENT, id: "inc_3", kind: "maintenance", status: "scheduled", severity: null, title: "Migration" }),
  "POST /api/v1/status/maintenances": () => ok({ id: "inc_3", message: "Maintenance annoncée." }),
  // Pages et composants (`apiPageSchemas.ts`, `keyPages.ts`).
  "GET /api/v1/status/pages/pg_1": () => ok(PAGE_DETAIL),
  "POST /api/v1/status/pages": (req) => {
    const body = bodyOf(req)
    if (body.slug === "prise") return { status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Cette adresse est déjà prise, choisis-en une autre." } }
    return body.name ? ok({ id: "pg_2", message: `Page « ${body.name} » créée (identifiant pg_2), pas encore publiée.` }) : invalid({ name: "Too small: expected string to have >=1 characters" })
  },
  "PATCH /api/v1/status/pages/pg_1": (req) => (bodyOf(req).accent_color === "rouge" ? invalid({ accent_color: "Couleur attendue au format #rrggbb." }) : ok({ id: "pg_1", message: "Page « Statut » modifiée." })),
  "POST /api/v1/status/pages/pg_1/publish": () => ok({ id: "pg_1", message: "Page « Statut » publiée." }),
  "POST /api/v1/status/pages/pg_1/unpublish": () => ok({ id: "pg_1", message: "Page « Statut » retirée du public." }),
  "DELETE /api/v1/status/pages/pg_1": () => ok({ id: "pg_1", message: "Page « Statut » supprimée avec ses incidents et ses abonnés." }),
  "GET /api/v1/status/pages/pg_1/components": () => ok({ data: [COMPONENT, { ...COMPONENT, id: "cmp_2", name: "Ancien", position: 1, hidden: true, group: null, monitor_ids: [] }] }),
  "POST /api/v1/status/pages/pg_1/components": () => ok({ id: "cmp_3", message: "Composant « Paiement » ajouté (identifiant cmp_3)." }),
  "PATCH /api/v1/status/pages/pg_1/components/cmp_1": () => ok({ id: "cmp_1", message: "Composant « Site » modifié." }),
  "DELETE /api/v1/status/pages/pg_1/components/cmp_1": () => ok({ id: "cmp_1", message: "Composant « Site » retiré de la page." }),
  // Domaine propre et abonnés (`keyDomains.ts`, `keySubscribers.ts`) ; la page pg_2 n'a pas de domaine.
  "GET /api/v1/status/pages/pg_1/domain": () => ok(PAGE_DOMAIN),
  "GET /api/v1/status/pages/pg_2/domain": () => ok({ available: true, domain: null }),
  "PUT /api/v1/status/pages/pg_1/domain": (req) =>
    bodyOf(req).hostname.includes(".") ? ok({ id: "pg_1", message: "Domaine ajouté : crée les enregistrements de GET …/domain, la vérification part d'elle-même." }) : invalid({ hostname: "Nom de domaine invalide, par exemple status.ton-entreprise.ch." }),
  "POST /api/v1/status/pages/pg_1/domain/verify": () => ok({ id: "pg_1", message: "Vérification lancée : relis GET …/domain dans une minute." }),
  "POST /api/v1/status/pages/pg_2/domain/verify": () => ({ status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Cette page n'a pas de domaine." } }),
  "DELETE /api/v1/status/pages/pg_1/domain": () => ok({ id: "pg_1", message: "Domaine retiré : la page ne répond plus qu'à son adresse status.hgdc.ch." }),
  "GET /api/v1/status/pages/pg_1/subscribers": () => ({ json: { data: [SUBSCRIBER], has_more: true, next_cursor: "c2" } }),
  "DELETE /api/v1/status/pages/pg_1/subscribers/sub_1": () => ok({ id: "sub_1", message: "Abonné retiré de la page." }),
  // Canaux et alertes entrantes (`keyChannels.ts`, `keyInbound.ts`) : le secret d'un webhook, l'adresse et le secret
  // d'une alerte entrante ne sortent qu'à la création ou à la rotation.
  "GET /api/v1/status/channels": () => ok({ data: [CHANNEL] }),
  "POST /api/v1/status/channels": (req) => {
    const body = bodyOf(req)
    if (!["email", "ntfy", "slack", "teams", "webhook"].includes(body.kind)) return invalid({ kind: "Invalid option: expected one of \"email\"|\"ntfy\"|\"webhook\"|\"slack\"|\"teams\"" })
    if (body.kind === "email") return ok({ id: "ch_2", message: `Canal « ${body.name} » créé : le destinataire doit confirmer par le lien reçu par e-mail.` })
    return ok({ id: "ch_2", message: `Canal « ${body.name} » créé (identifiant ch_2).`, ...(body.kind === "webhook" ? { secret: CHANNEL_SECRET } : {}) })
  },
  "DELETE /api/v1/status/channels/ch_1": () => ok({ id: "ch_1", message: "Canal « Slack ops » supprimé, retiré de ses moniteurs." }),
  "POST /api/v1/status/channels/ch_1/test": () => ok({ id: "ch_1", message: "Alerte de test envoyée sur « Slack ops »." }),
  "GET /api/v1/status/channels/ch_1/deliveries": () => ({ json: { data: [CHANNEL_DELIVERY], has_more: true, next_cursor: "c2" } }),
  "GET /api/v1/status/inbound": () => ok({ data: [INBOUND] }),
  "GET /api/v1/status/inbound/in_1": () => ok(INBOUND_DETAIL),
  "POST /api/v1/status/inbound": (req) => ok({ id: "in_2", message: `Alerte externe « ${bodyOf(req).name} » créée, en essai : envoie un message, puis passe-la en service.`, hook_url: HOOK_URL, ...(bodyOf(req).signed ? { secret: INBOUND_SECRET } : {}) }),
  "PATCH /api/v1/status/inbound/in_1": (req) => (bodyOf(req).min_duration_seconds > 3600 ? invalid({ min_duration_seconds: "Too big: expected number to be <=3600" }) : ok({ id: "in_1", message: "Alerte externe « Grafana prod » modifiée." })),
  "POST /api/v1/status/inbound/in_1/rotate": (req) => {
    const { address, secret } = bodyOf(req)
    return ok({ id: "in_1", message: [address ? "Nouvelle adresse." : null, secret === "none" ? "Secret retiré." : secret ? "Nouveau secret." : null].filter(Boolean).join(" "), ...(address ? { hook_url: HOOK_URL } : {}), ...(secret === "new" ? { secret: INBOUND_SECRET } : {}) })
  },
  "DELETE /api/v1/status/inbound/in_1": () => ok({ id: "in_1", message: "Alerte externe « Grafana prod » supprimée avec son historique." }),
  // Contrôles, pannes, gestes de la console sur un incident, clés (`keyHistory.ts`, `keyIncidents.ts`, `keyList.ts`).
  "GET /api/v1/status/monitors/mon_1/checks": () => ({ json: { data: [{ at: "2026-11-30T10:00:00.000Z", ok: false, probe: "forge", latency_ms: 812, status_code: 503, error: "Réponse 503" }], has_more: true, next_cursor: "c2" } }),
  "GET /api/v1/status/monitors/mon_1/outages": () => ({ json: { data: [{ id: "out_1", started_at: "2026-11-29T08:00:00.000Z", resolved_at: null, cause: "Réponse 503", confirmed_by: ["forge", "edge"], imported_from: null }], has_more: false, next_cursor: null } }),
  "PATCH /api/v1/status/incidents/inc_1": (req) => (bodyOf(req).title?.length > 120 ? invalid({ title: "Too big: expected string to have <=120 characters" }) : ok({ id: "inc_1", message: "Titre modifié." })),
  "PATCH /api/v1/status/incidents/inc_1/updates/upd_1": () => ok({ id: "inc_1", message: "Mise à jour corrigée (« Modifié le … »), sans e-mail." }),
  "POST /api/v1/status/incidents/inc_1/take-over": () => ok({ id: "inc_1", message: "Incident pris en main : il n'avance plus seul." }),
  "POST /api/v1/status/incidents/inc_1/merge": () => ok({ id: "inc_1", message: "Incidents fusionnés." }),
  "DELETE /api/v1/status/incidents/inc_1": () => ok({ id: "inc_1", message: "Incident supprimé avec sa chronologie." }),
  "GET /api/v1/status/keys": () => ok({ data: [{ id: "key_1", name: "CLI basalte", preview: "test-…-key", scopes: ["status.write"], status: "active", created_at: "2026-11-01T10:00:00.000Z", created_by: "Anne", expires_at: null, last_used_at: "2026-11-30T10:00:00.000Z" }] }),
  "GET /api/v1/host/projects": () => ok({ data: [{ id: "prj_1", name: "Site", slug: "site", productionDeploymentId: "dpl_1", createdAt: 1 }] }),
}

/** La réponse d'une route d'E-mails ou de Surveillance, ou `undefined` (404). @param {Request} req */
export const productAnswer = (req) => ROUTES[`${req.method} ${req.path}`]?.(req)
