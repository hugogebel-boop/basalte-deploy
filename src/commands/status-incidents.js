// Famille `status`, pages, incidents et maintenances : `/api/v1/status/pages`, `/incidents`, `/maintenances` (routes :
// `convex/status/api.ts` du module, corps : `shared/status/apiSchemas.ts` et `apiAlertSchemas.ts`). Un incident se
// déclare et se suit en public : avec `--notify`, les abonnés de la page reçoivent un e-mail, d'où la confirmation (ou
// `--yes`). Suivent les gestes de la console : renommer, corriger une mise à jour, prendre en main, fusionner, supprimer.

import { ApiCommand, DeleteCommand, idArg, paging } from "../api-command.js"
import { stringOf } from "../command.js"
import { confirm, YES } from "../stdin.js"
import { defined, pairsOf } from "../options.js"
import { zurich } from "../format.js"

/**
 * @typedef {{ id: string, status: string, severity: string | null, page_name: string, title: string }} Incident
 * @typedef {{ id: string, kind: string, title: string, status: string, open: boolean, severity: string | null,
 *   test: boolean, created_at: string | null, resolved_at: string | null, scheduled_for: string | null,
 *   scheduled_until: string | null, page: { id: string, name: string } | null,
 *   affected: { component_id: string, name: string, status: string }[],
 *   updates: { id: string, created_at: string | null, status: string, body: string, emailed: boolean }[] }} IncidentDetail
 * @typedef {{ id: string | null, message: string }} Outcome
 */

export class PagesListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages list",
      effect: "read",
      summary: "Liste les pages de statut : publiée ou non, abonnements, adresse (GET /api/v1/status/pages).",
      examples: ["basalte status pages list", "basalte status pages list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: { id: string, name: string, url: string, published: boolean, subscriptions_enabled: boolean }[] }} */ (
      await this.http(ctx, values)("/pages")
    )
    const rows = page.data.map((p) => [p.id, p.published ? "publiée" : "brouillon", p.subscriptions_enabled ? "abonnements" : "", p.name, p.url])
    ctx.output.list(page, rows, "")
    return 0
  }
}

/** `incidents list` et `maintenances list` : même requête, même réponse, deux routes. */
export class EventsListCommand extends ApiCommand {
  /** @param {"incidents" | "maintenances"} kind */
  constructor(kind) {
    super("status", {
      name: `status ${kind} list`,
      effect: "read",
      summary: `Liste les ${kind === "incidents" ? "incidents" : "maintenances"} des pages de statut (GET /api/v1/status/${kind}).`,
      options: {
        state: { type: "string", description: "open (en cours, défaut) ou closed (clos)" },
        search: { type: "string", description: "mot cherché dans les titres, 100 caractères au plus", mcp: false },
        test: { type: "string", description: "real (vrais événements seulement) ou test (essais seulement)", mcp: false },
        ...paging("cursor"),
      },
      examples: [`basalte status ${kind} list`, `basalte status ${kind} list --state closed --json`, `basalte status ${kind} list --search panne --test real`],
    })
    this.kind = kind
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { state: stringOf(values.state), q: stringOf(values.search), test: stringOf(values.test), limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {{ data: Incident[], has_more: boolean, next_cursor: string | null }} */ (
      await this.http(ctx, values)(`/${this.kind}`, { query })
    )
    const rows = page.data.map((incident) => [incident.id, incident.status, incident.severity ?? "", incident.page_name, incident.title])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

const INCIDENT_ID = idArg("identifiant de l'incident ou de la maintenance (`basalte status incidents list`)")

export class IncidentsGetCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents get",
      effect: "read",
      summary: "Montre un incident ou une maintenance et ses 20 dernières mises à jour publiques (GET /api/v1/status/incidents/{id}).",
      args: INCIDENT_ID,
      examples: ["basalte status incidents get <id>", "basalte status incidents get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const i = /** @type {IncidentDetail} */ (await this.http(ctx, values)(`/incidents/${encodeURIComponent(id)}`))
    // L'identifiant d'une mise à jour sert à `status incidents edit-update`.
    const updates = i.updates.map((u) => `${zurich(u.created_at) ?? ""}  ${u.status}${u.emailed ? " (e-mail)" : ""}  ${u.id}\n  ${u.body}`)
    ctx.output.fields(
      i,
      [
        ["Identifiant", i.id],
        ["Titre", i.title],
        ["Type", `${i.kind}${i.test ? ", test" : ""}`],
        ["État", `${i.status}${i.open ? "" : ", clos"}`],
        ["Gravité", i.severity],
        ["Page", i.page?.name],
        ["Composants", i.affected.map((a) => `${a.name} (${a.status})`)],
        ["Prévue du", zurich(i.scheduled_for)],
        ["Prévue au", zurich(i.scheduled_until)],
        ["Ouvert le", zurich(i.created_at)],
        ["Résolu le", zurich(i.resolved_at)],
      ],
      updates,
    )
    return 0
  }
}

/** Options communes aux écritures publiques. */
const NOTIFY = /** @type {import("../command.js").OptionSpec} */ ({
  type: "boolean",
  description: "prévient les abonnés de la page par e-mail (confirmation, ou --yes hors terminal)",
})
const AFFECTED = /** @type {import("../command.js").OptionSpec} */ ({
  type: "string",
  multiple: true,
  description: "composant touché, id=état (operational, degraded_performance, partial_outage, major_outage, under_maintenance) ; répétable",
})
const SEVERITY = /** @type {import("../command.js").OptionSpec} */ ({ type: "string", description: "minor, major ou critical" })
const BODY = /** @type {import("../command.js").OptionSpec} */ ({ type: "string", description: "message public, Markdown réduit, 5000 caractères au plus" })

/** `--affected id=état` vers le champ `affected` de l'API. @param {import("../command.js").Values} values */
const affectedOf = (values) => pairsOf(values, "affected")?.map(([component_id, status]) => ({ component_id, status }))

/**
 * Écrit un événement public : confirmation si `--notify`, puis l'appel. Rejouée après une panne, une déclaration ou une
 * mise à jour serait publiée deux fois : seul un 429 se rejoue.
 * @param {ApiCommand} command
 * @param {import("../command.js").Context} ctx
 * @param {import("../command.js").Values} values
 * @param {string} path
 * @param {Record<string, unknown>} body
 */
async function publish(command, ctx, values, path, body) {
  const http = command.http(ctx, values)
  if (values.notify) await confirm(ctx, values, "Prévenir les abonnés de la page par e-mail ?", command.name)
  const done = /** @type {Outcome} */ (await http(path, { method: "POST", json: { ...body, ...(values.notify ? { notify: true } : {}) }, retry: "refused" }))
  ctx.output.done(done, done.message)
  return 0
}

export class IncidentsCreateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents create",
      effect: "write",
      summary: "Déclare un incident sur une page de statut (POST /api/v1/status/incidents).",
      options: {
        "page-id": { type: "string", description: "page de statut (`basalte status pages list`)" },
        title: { type: "string", description: "titre, 120 caractères au plus" },
        status: { type: "string", description: "investigating, identified ou monitoring" },
        body: BODY,
        severity: SEVERITY,
        affected: AFFECTED,
        notify: NOTIFY,
        test: { type: "boolean", description: "incident de test : dans la console seulement, jamais public" },
        yes: YES,
      },
      examples: [
        'basalte status incidents create --page-id <page> --title "Lenteurs" --status investigating --body "Nous regardons."',
        'basalte status incidents create --page-id <page> --title Panne --status identified --body "Cause trouvée." --affected <composant>=major_outage --notify --yes',
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = {
      page_id: this.need(values, "page-id"),
      title: this.need(values, "title"),
      status: this.need(values, "status"),
      body: this.need(values, "body"),
      ...defined({ severity: stringOf(values.severity), affected: affectedOf(values), test: values.test ? true : undefined }),
    }
    return publish(this, ctx, values, "/incidents", body)
  }
}

export class IncidentsUpdateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents update",
      effect: "write",
      summary: "Publie une mise à jour d'un incident ou d'une maintenance (POST /api/v1/status/incidents/{id}/updates).",
      args: INCIDENT_ID,
      options: {
        status: { type: "string", description: "incident : investigating, identified, monitoring, resolved ; maintenance : scheduled, in_progress, verifying, completed" },
        body: BODY,
        severity: SEVERITY,
        affected: { ...AFFECTED, description: `${AFFECTED.description} ; absent, les composants ne changent pas` },
        notify: NOTIFY,
        yes: YES,
      },
      examples: [
        'basalte status incidents update <id> --status identified --body "Cause trouvée, correctif en cours."',
        'basalte status incidents update <id> --status monitoring --body "Corrigé, nous surveillons." --notify --yes',
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const body = {
      status: this.need(values, "status"),
      body: this.need(values, "body"),
      ...defined({ severity: stringOf(values.severity), affected: affectedOf(values) }),
    }
    return publish(this, ctx, values, `/incidents/${encodeURIComponent(id)}/updates`, body)
  }
}

export class IncidentsResolveCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents resolve",
      effect: "write",
      summary: "Clôt un incident avec un dernier message (POST /api/v1/status/incidents/{id}/resolve).",
      args: INCIDENT_ID,
      options: { body: BODY, notify: NOTIFY, yes: YES },
      examples: ['basalte status incidents resolve <id> --body "Tout fonctionne à nouveau."', 'basalte status incidents resolve <id> --body "Résolu." --notify --yes --json'],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    return publish(this, ctx, values, `/incidents/${encodeURIComponent(id)}/resolve`, { body: this.need(values, "body") })
  }
}

export class MaintenancesCreateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status maintenances create",
      effect: "write",
      summary: "Annonce une maintenance sur une page de statut (POST /api/v1/status/maintenances).",
      options: {
        "page-id": { type: "string", description: "page de statut (`basalte status pages list`)" },
        title: { type: "string", description: "titre, 120 caractères au plus" },
        body: BODY,
        "starts-at": { type: "string", description: "début, ISO 8601 avec fuseau (2026-12-01T22:00:00+01:00)" },
        "ends-at": { type: "string", description: "fin, ISO 8601 avec fuseau" },
        affected: AFFECTED,
        notify: NOTIFY,
        test: { type: "boolean", description: "maintenance de test : dans la console seulement, jamais publique" },
        yes: YES,
      },
      examples: [
        'basalte status maintenances create --page-id <page> --title "Mise à jour" --body "Coupure brève." --starts-at 2026-12-01T22:00:00+01:00 --ends-at 2026-12-01T23:00:00+01:00',
        "basalte status maintenances create --page-id <page> --title Migration --body Migration --starts-at … --ends-at … --notify --yes --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = {
      page_id: this.need(values, "page-id"),
      title: this.need(values, "title"),
      body: this.need(values, "body"),
      starts_at: this.need(values, "starts-at"),
      ends_at: this.need(values, "ends-at"),
      ...defined({ affected: affectedOf(values), test: values.test ? true : undefined }),
    }
    return publish(this, ctx, values, "/maintenances", body)
  }
}

/** Le chemin d'un incident. @param {string} id */
const incidentPath = (id) => `/incidents/${encodeURIComponent(id)}`

export class IncidentsRenameCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents rename",
      effect: "write",
      summary: "Change le titre d'un incident ou d'une maintenance, sans prévenir les abonnés (PATCH /api/v1/status/incidents/{id}).",
      args: INCIDENT_ID,
      options: { title: { type: "string", description: "nouveau titre, 120 caractères au plus" } },
      examples: ['basalte status incidents rename <id> --title "Paiements lents"'],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const body = { title: this.need(values, "title") }
    const done = /** @type {Outcome} */ (await this.http(ctx, values)(incidentPath(id), { method: "PATCH", json: body }))
    ctx.output.done(done, done.message)
    return 0
  }
}

export class IncidentsEditUpdateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents edit-update",
      effect: "write",
      summary:
        "Corrige le texte d'une mise à jour publiée ; la page affiche « Modifié le … », sans e-mail (PATCH /api/v1/status/incidents/{id}/updates/{update-id}).",
      args: [...INCIDENT_ID, { name: "update-id", description: "identifiant de la mise à jour (`basalte status incidents get <id>`)" }],
      options: { body: BODY },
      examples: ['basalte status incidents edit-update <id> <update-id> --body "Cause trouvée : un certificat expiré."'],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const [id, update] = [this.need(values, "id"), this.need(values, "update-id")]
    const body = { body: this.need(values, "body") }
    const done = /** @type {Outcome} */ (await this.http(ctx, values)(`${incidentPath(id)}/updates/${encodeURIComponent(update)}`, { method: "PATCH", json: body }))
    ctx.output.done(done, done.message)
    return 0
  }
}

export class IncidentsTakeOverCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents take-over",
      effect: "write",
      summary: "Prend en main un incident ouvert seul par Surveillance : il n'avance plus de lui-même (POST /api/v1/status/incidents/{id}/take-over).",
      args: INCIDENT_ID,
      examples: ["basalte status incidents take-over <id>", "basalte status incidents take-over <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const done = /** @type {Outcome} */ (await this.http(ctx, values)(`${incidentPath(id)}/take-over`, { method: "POST", retry: "refused" }))
    ctx.output.done(done, done.message)
    return 0
  }
}

export class IncidentsMergeCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents merge",
      effect: "destructive",
      summary: "Fond un incident dans un autre, qui seul reste (POST /api/v1/status/incidents/{into}/merge, avec absorbed_id).",
      args: idArg("identifiant de l'incident à fondre, qui disparaît (`basalte status incidents list`)"),
      options: { into: { type: "string", description: "identifiant de l'incident qui reste et reçoit l'autre" }, yes: YES },
      examples: ["basalte status incidents merge <id> --into <autre>", "basalte status incidents merge <id> --into <autre> --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const [id, into] = [this.need(values, "id"), this.need(values, "into")]
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Fondre l'incident ${id} dans ${into} ? Seul ${into} restera, c'est sans retour.`, this.name)
    // Rejouée après une panne, la fusion répondrait que l'incident fondu n'existe plus : seul un 429 se rejoue.
    const done = /** @type {Outcome} */ (await http(`${incidentPath(into)}/merge`, { method: "POST", json: { absorbed_id: id }, retry: "refused" }))
    ctx.output.done(done, done.message)
    return 0
  }
}

export const incidentsDelete = () =>
  new DeleteCommand("status", { name: "status incidents delete", path: "/incidents", what: "l'incident", list: "status incidents list" })
