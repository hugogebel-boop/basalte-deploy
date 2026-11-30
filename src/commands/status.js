// Famille `status` : l'API par clé de Surveillance, `/api/v1/status/…` (routes : `convex/status/api.ts` du module).

import { ApiCommand } from "../api-command.js"
import { stringOf } from "../command.js"

const PAGING = /** @type {Record<string, import("../command.js").OptionSpec>} */ ({
  limit: { type: "string", description: "nombre d'éléments par page, de 1 à 100" },
  cursor: { type: "string", description: "curseur de la page suivante, donné par la page précédente" },
})

/** @template T @typedef {{ data: T[], has_more: boolean, next_cursor: string | null }} Page */

export class MonitorsListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status monitors list",
      effect: "read",
      summary: "Liste les moniteurs et leur état (GET /api/v1/status/monitors).",
      options: PAGING,
      examples: ["basalte status monitors list", "basalte status monitors list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {Page<{ id: string, name: string, kind: string, status: string, url: string | null }>} */ (
      await this.http(ctx, values)("/monitors", { query })
    )
    ctx.output.list(page, page.data.map((monitor) => [monitor.id, monitor.status, monitor.kind, monitor.name, monitor.url ?? ""]), "--cursor")
    return 0
  }
}

/** `pause` et `resume` ne diffèrent que par le verbe de la route : une classe, deux instances. */
export class MonitorActionCommand extends ApiCommand {
  /** @param {"pause" | "resume"} verb @param {string} summary */
  constructor(verb, summary) {
    super("status", {
      name: `status monitors ${verb}`,
      effect: "write",
      summary: `${summary} (POST /api/v1/status/monitors/{id}/${verb}).`,
      args: [{ name: "id", description: "identifiant du moniteur (`basalte status monitors list`)" }],
      examples: [`basalte status monitors ${verb} <id>`],
    })
    this.verb = verb
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    // Mettre en pause un moniteur déjà en pause ne change rien : l'appel se rejoue sans risque.
    const done = /** @type {{ id: string | null, message: string }} */ (
      await this.http(ctx, values)(`/monitors/${encodeURIComponent(id)}/${this.verb}`, { method: "POST", retry: "always" })
    )
    ctx.output.done(done, done.message)
    return 0
  }
}

export class IncidentsListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status incidents list",
      effect: "read",
      summary: "Liste les incidents des pages de statut (GET /api/v1/status/incidents).",
      options: { state: { type: "string", description: "open (en cours, défaut) ou closed (clos)" }, ...PAGING },
      examples: ["basalte status incidents list", "basalte status incidents list --state closed --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { state: stringOf(values.state), limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {Page<{ id: string, status: string, severity: string | null, page_name: string, title: string }>} */ (
      await this.http(ctx, values)("/incidents", { query })
    )
    const rows = page.data.map((incident) => [incident.id, incident.status, incident.severity ?? "", incident.page_name, incident.title])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}
