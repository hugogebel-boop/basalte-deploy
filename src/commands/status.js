// Famille `status`, moniteurs et clés : l'API par clé de Surveillance, `/api/v1/status/monitors` et `/keys` (routes :
// `convex/status/api.ts` du module, corps : `shared/status/apiSchemas.ts` et `apiAlertSchemas.ts`). Incidents et
// maintenances : `status-incidents.js` ; pages et composants : `status-pages.js` ; domaine et abonnés :
// `status-domain.js` ; canaux et alertes entrantes : `status-alerts.js`.

import { ApiCommand, DeleteCommand, idArg, paging } from "../api-command.js"
import { isInUse } from "./keys.js"
import { stringOf } from "../command.js"
import { allOf, bodyFromFile, clearable, defined, FROM_FILE, intOf } from "../options.js"
import { zurich, zurichDay } from "../format.js"

/** @template T @typedef {{ data: T[], has_more: boolean, next_cursor: string | null }} Page */

/**
 * @typedef {{ id: string, name: string, kind: string, status: string, url: string | null, since: string | null,
 *   last_check_at: string | null, last_ping_at: string | null, last_latency_ms: number | null, last_error: string | null,
 *   interval_seconds: number, uptime_30d: number | null, channel_ids: string[], external_id: string | null }} Monitor
 * @typedef {Monitor & { period_seconds: number | null, grace_seconds: number | null, cron: string | null,
 *   timezone: string | null, next_expected_at: string | null, http: { method: string, expected_status: string[],
 *   keyword: string | null } | null, uptime_90d: number | null, outages_90d: number }} MonitorDetail
 * @typedef {{ id: string | null, message: string, ping_url?: string }} Outcome réponse d'une écriture
 */

const MONITOR_ID = idArg("identifiant du moniteur (`basalte status monitors list`)")

export class MonitorsListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status monitors list",
      effect: "read",
      summary: "Liste les moniteurs et leur état (GET /api/v1/status/monitors).",
      options: paging("cursor"),
      examples: ["basalte status monitors list", "basalte status monitors list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {Page<Monitor>} */ (await this.http(ctx, values)("/monitors", { query }))
    ctx.output.list(page, page.data.map((monitor) => [monitor.id, monitor.status, monitor.kind, monitor.name, monitor.url ?? ""]), "--cursor")
    return 0
  }
}

/** Une part de 0 à 1 en pourcentage, ou `null`. @param {number | null} share */
const percent = (share) => (share === null ? null : `${(share * 100).toFixed(2)} %`)

export class MonitorsGetCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status monitors get",
      effect: "read",
      summary: "Montre un moniteur : état, réglages, disponibilité, dernière erreur (GET /api/v1/status/monitors/{id}).",
      args: MONITOR_ID,
      examples: ["basalte status monitors get <id>", "basalte status monitors get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const m = /** @type {MonitorDetail} */ (await this.http(ctx, values)(`/monitors/${encodeURIComponent(id)}`))
    ctx.output.fields(m, [
      ["Identifiant", m.id],
      ["Nom", m.name],
      ["Type", m.kind],
      ["État", m.since ? `${m.status} depuis ${zurich(m.since)}` : m.status],
      ["Adresse", m.url],
      ["Méthode", m.http?.method],
      ["Statuts attendus", m.http?.expected_status],
      ["Mot attendu", m.http?.keyword],
      ["Intervalle", m.kind === "http" ? `${m.interval_seconds} s` : null],
      ["Période", m.period_seconds === null ? null : `${m.period_seconds} s`],
      ["Cron", m.cron && `${m.cron} (${m.timezone ?? "Europe/Zurich"})`],
      ["Tolérance", m.grace_seconds === null ? null : `${m.grace_seconds} s`],
      ["Prochain ping", zurich(m.next_expected_at)],
      ["Dernier contrôle", zurich(m.last_check_at ?? m.last_ping_at)],
      ["Latence", m.last_latency_ms === null ? null : `${m.last_latency_ms} ms`],
      ["Dernière erreur", m.last_error],
      ["Dispo. 30 j", percent(m.uptime_30d)],
      ["Dispo. 90 j", percent(m.uptime_90d)],
      ["Pannes 90 j", m.outages_90d],
      ["Canaux", m.channel_ids],
      ["Identifiant externe", m.external_id],
    ])
    return 0
  }
}

/** Les champs d'un moniteur en options, aux noms de l'API ; le reste par `--from-file`. */
const MONITOR_FIELDS = /** @type {import("../api-command.js").Options} */ ({
  name: { type: "string", description: "nom, 100 caractères au plus" },
  url: { type: "string", description: "moniteur HTTP : l'adresse appelée" },
  method: { type: "string", description: "moniteur HTTP : GET (défaut), HEAD, POST, PUT ou PATCH" },
  "interval-seconds": { type: "string", description: "moniteur HTTP : 30, 60 (défaut), 120, 300, 600, 900, 1800 ou 3600" },
  keyword: { type: "string", description: "moniteur HTTP : mot attendu dans la réponse ; à la mise à jour, \"\" l'efface" },
  "expected-status": { type: "string", multiple: true, description: "moniteur HTTP : code ou classe attendus (200, 2xx) ; répétable" },
  "period-seconds": { type: "string", description: "heartbeat : secondes attendues entre deux pings (60 à 30 jours)" },
  cron: { type: "string", description: "heartbeat : planning cron à 5 champs, à la place de --period-seconds ; à la mise à jour, \"\" revient à l'intervalle fixe" },
  timezone: { type: "string", description: "heartbeat : fuseau IANA du cron (défaut : Europe/Zurich)" },
  "grace-seconds": { type: "string", description: "heartbeat : tolérance après l'heure attendue, de 60 à 86400" },
  "channel-id": { type: "string", multiple: true, description: "canal d'alerte (identifiant de la console) ; répétable" },
  "external-id": { type: "string", description: "identifiant choisi par ton outil, unique dans l'organisation ; à la mise à jour, \"\" l'efface" },
  "from-file": FROM_FILE,
})

/**
 * Le corps : celui de `--from-file`, complété par les options (noms de champs de l'API). Le serveur le valide et rend
 * ses refus champ par champ.
 * @param {import("../command.js").Context} ctx
 * @param {import("../command.js").Values} values
 * @returns {Record<string, unknown>}
 */
function monitorBody(ctx, values) {
  const body = bodyFromFile(ctx.cwd, values)
  const heartbeat = defined({
    period_seconds: intOf(values, "period-seconds"),
    cron: clearable(values, "cron"),
    timezone: stringOf(values.timezone),
    grace_seconds: intOf(values, "grace-seconds"),
  })
  const fields = defined({
    name: stringOf(values.name),
    url: stringOf(values.url),
    method: stringOf(values.method),
    interval_seconds: intOf(values, "interval-seconds"),
    keyword: clearable(values, "keyword"),
    expected_status: allOf(values, "expected-status"),
    channel_ids: allOf(values, "channel-id"),
    external_id: clearable(values, "external-id"),
  })
  const merged = Object.keys(heartbeat).length ? { heartbeat: { .../** @type {object} */ (body.heartbeat ?? {}), ...heartbeat } } : {}
  return { ...body, ...fields, ...merged }
}

export class MonitorsCreateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status monitors create",
      effect: "write",
      summary: "Crée un moniteur HTTP (--url) ou heartbeat (--period-seconds, --cron) ; pour un heartbeat, écrit l'adresse de ping, montrée cette fois seulement (POST /api/v1/status/monitors).",
      options: MONITOR_FIELDS,
      examples: [
        "basalte status monitors create --name Site --url https://exemple.ch --interval-seconds 300 --expected-status 2xx",
        "basalte status monitors create --name Sauvegarde --period-seconds 86400 --grace-seconds 3600 --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = monitorBody(ctx, values)
    if (body.name === undefined) this.need(values, "name")
    // Rejouée après une panne, la création ferait un second moniteur : seul un 429 se rejoue.
    const created = /** @type {Outcome} */ (await this.http(ctx, values)("/monitors", { method: "POST", json: body, retry: "refused" }))
    if (created.ping_url) {
      if (!ctx.output.json) ctx.output.info(`${created.message} Moniteur ${created.id}. Adresse de ping ci-dessous : elle ne sera plus montrée, garde-la maintenant.`)
      ctx.output.result(created, created.ping_url)
    } else {
      if (!ctx.output.json) ctx.output.info(created.message)
      ctx.output.result(created, created.id ?? "")
    }
    return 0
  }
}

export class MonitorsUpdateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status monitors update",
      effect: "write",
      summary: "Change un moniteur ; un champ absent ne change pas, son type non plus (PATCH /api/v1/status/monitors/{id}).",
      args: MONITOR_ID,
      options: MONITOR_FIELDS,
      examples: ["basalte status monitors update <id> --interval-seconds 60", "basalte status monitors update <id> --from-file moniteur.json --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const body = this.changes(monitorBody(ctx, values))
    const done = /** @type {Outcome} */ (await this.http(ctx, values)(`/monitors/${encodeURIComponent(id)}`, { method: "PATCH", json: body }))
    ctx.output.done(done, done.message)
    return 0
  }
}

export const monitorsDelete = () =>
  new DeleteCommand("status", { name: "status monitors delete", path: "/monitors", what: "le moniteur", list: "status monitors list" })

/** `pause` et `resume` ne diffèrent que par le verbe de la route : une classe, deux instances. */
export class MonitorActionCommand extends ApiCommand {
  /** @param {"pause" | "resume"} verb @param {string} summary */
  constructor(verb, summary) {
    super("status", {
      name: `status monitors ${verb}`,
      effect: "write",
      summary: `${summary} (POST /api/v1/status/monitors/{id}/${verb}).`,
      args: MONITOR_ID,
      examples: [`basalte status monitors ${verb} <id>`],
    })
    this.verb = verb
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    // Mettre en pause un moniteur déjà en pause ne change rien : l'appel se rejoue sans risque.
    const done = /** @type {Outcome} */ (
      await this.http(ctx, values)(`/monitors/${encodeURIComponent(id)}/${this.verb}`, { method: "POST", retry: "always" })
    )
    ctx.output.done(done, done.message)
    return 0
  }
}

/**
 * @typedef {{ at: string | null, ok: boolean, probe: string, latency_ms: number | null, status_code: number | null,
 *   error: string | null }} Check
 * @typedef {{ id: string, started_at: string | null, resolved_at: string | null, cause: string | null,
 *   confirmed_by: string[], imported_from: string | null }} Outage
 */

export class MonitorChecksCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status monitors checks",
      effect: "read",
      summary: "Liste les contrôles d'un moniteur, du plus récent : résultat, sonde, latence, statut HTTP, erreur (GET /api/v1/status/monitors/{id}/checks).",
      args: MONITOR_ID,
      options: {
        result: { type: "string", description: "ok ou fail" },
        "status-code": { type: "string", description: "seulement ce statut HTTP (100 à 599)" },
        since: { type: "string", description: "depuis cette date, ISO 8601 avec fuseau ; défaut : tout l'historique gardé" },
        ...paging("cursor"),
      },
      examples: ["basalte status monitors checks <id>", "basalte status monitors checks <id> --result fail --since 2026-11-30T00:00:00+01:00 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const query = { result: stringOf(values.result), status_code: stringOf(values["status-code"]), since: stringOf(values.since), limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {Page<Check>} */ (await this.http(ctx, values)(`/monitors/${encodeURIComponent(id)}/checks`, { query }))
    const rows = page.data.map((c) => [
      zurich(c.at) ?? "",
      c.ok ? "ok" : "échec",
      c.probe,
      c.latency_ms === null ? "" : `${c.latency_ms} ms`,
      c.status_code === null ? "" : `HTTP ${c.status_code}`,
      c.error ?? "",
    ])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

export class MonitorOutagesCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status monitors outages",
      effect: "read",
      summary: "Liste les pannes d'un moniteur, de la plus récente : début, fin, cause, sondes qui l'ont confirmée (GET /api/v1/status/monitors/{id}/outages).",
      args: MONITOR_ID,
      options: paging("cursor"),
      examples: ["basalte status monitors outages <id>", "basalte status monitors outages <id> --limit 100 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const query = { limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {Page<Outage>} */ (await this.http(ctx, values)(`/monitors/${encodeURIComponent(id)}/outages`, { query }))
    const rows = page.data.map((o) => [o.id, zurich(o.started_at) ?? "", zurich(o.resolved_at) ?? "en cours", o.cause ?? "", o.confirmed_by.join(","), o.imported_from ? `importée de ${o.imported_from}` : ""])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

/**
 * @typedef {{ id: string, name: string, preview: string, scopes: string[], status: string, created_at: string | null,
 *   created_by: string, expires_at: string | null, last_used_at: string | null }} StatusKey
 */

export class StatusKeysListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status keys list",
      effect: "read",
      summary:
        "Liste les clés d'API de Surveillance de l'organisation : aperçu, état, nom, portées, dernier usage ; « en usage » marque la clé de l'appel. Clé « Écriture » (GET /api/v1/status/keys).",
      examples: ["basalte status keys list", "basalte status keys list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { token } = this.access(ctx, values)
    const page = /** @type {{ data: StatusKey[] }} */ (await this.http(ctx, values)("/keys"))
    const rows = page.data.map((k) => [k.id, k.preview, k.status, k.name, k.scopes.join(","), zurichDay(k.last_used_at) ?? "", isInUse(k.preview, token) ? "en usage" : ""])
    ctx.output.list(page, rows, "")
    return 0
  }
}
