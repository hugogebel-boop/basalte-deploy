// Familles `projects` et `deployments` : l'API de build de Déploiements, `/api/v1/host/projects/…`
// (contrat : `shared/host/build.openapi.json` du module).

import { ApiCommand, ProjectCommand } from "../api-command.js"
import { stringOf } from "../command.js"
import { confirm, YES } from "../stdin.js"

/**
 * @typedef {{ id: string, url: string, target: string, status: string, createdAt: number, production: boolean,
 *   branch: string | null }} Deployment
 */

const day = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ")

export class ProjectsListCommand extends ApiCommand {
  constructor() {
    super("host", {
      name: "projects list",
      effect: "read",
      summary: "Liste les projets de Déploiements que la clé voit (GET /api/v1/host/projects).",
      examples: ["basalte projects list", "basalte projects list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: { id: string, slug: string, name: string, productionDeploymentId: string | null }[] }} */ (
      await this.http(ctx, values)("/projects")
    )
    ctx.output.list(page, page.data.map((p) => [p.slug, p.id, p.name, p.productionDeploymentId ?? "pas en ligne"]), "")
    return 0
  }
}

export class DeploymentsListCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments list",
      effect: "read",
      summary: "Liste les déploiements du projet, du plus récent au plus ancien ; « en ligne » marque la production.",
      options: {
        target: { type: "string", description: "production ou preview" },
        limit: { type: "string", description: "nombre de déploiements par page, de 1 à 100 (défaut : 20)" },
        cursor: { type: "string", description: "curseur de la page suivante, donné par la page précédente" },
      },
      examples: ["basalte deployments list --project mon-site", "basalte deployments list --project mon-site --target production --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { target: stringOf(values.target), limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {{ data: Deployment[], has_more: boolean, next_cursor: string | null }} */ (
      await this.client(ctx, values).deployments(query)
    )
    const rows = page.data.map((d) => [d.id, day(d.createdAt), d.target, d.status, d.production ? "en ligne" : "", d.branch ?? "", d.url])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

export class PromoteCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments promote",
      effect: "destructive",
      summary: "Met un déploiement prêt en production, sans le reconstruire.",
      args: [{ name: "id", description: "identifiant du déploiement (`basalte deployments list`)" }],
      options: { yes: YES },
      examples: ["basalte deployments promote <id> --project mon-site", "basalte deployments promote <id> --project mon-site --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const client = this.client(ctx, values)
    await confirm(ctx, values, `Mettre ${id} en production ?`, this.name)
    const state = /** @type {Deployment} */ (await client.promote(id))
    ctx.output.result(state, state.url)
    return 0
  }
}

export class RollbackCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments rollback",
      effect: "destructive",
      summary: "Remet en production la version de production précédente, ou celle de --to.",
      options: { to: { type: "string", description: "identifiant d'une version de production prête" }, yes: YES },
      examples: ["basalte deployments rollback --project mon-site", "basalte deployments rollback --project mon-site --to <id> --yes"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const to = stringOf(values.to)
    const client = this.client(ctx, values)
    await confirm(ctx, values, `Remettre en production ${to ?? "la version précédente"} ?`, this.name)
    const state = /** @type {Deployment} */ (await client.rollback(to ? { deployment: to } : {}))
    ctx.output.result(state, state.url)
    return 0
  }
}
