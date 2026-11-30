// Familles `projects` et `deployments` : l'API de build de Déploiements, `/api/v1/host/projects/…`
// (contrat : `shared/host/build.openapi.json` du module).

import { ApiCommand, ProjectCommand } from "../api-command.js"
import { stringOf } from "../command.js"
import { BasalteError, EXIT, usageError } from "../errors.js"
import { confirm, YES } from "../stdin.js"

/**
 * @typedef {{ id: string, url: string, target: string, status: string, done: boolean, createdAt: number,
 *   readyAt: number | null, errorMessage: string | null }} State `GET …/deployments/:id`
 * @typedef {State & { production: boolean, branch: string | null, commitSha: string | null }} Deployment un élément
 *   de `GET …/deployments`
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

/** Pages de 100 lues au plus pour trouver la branche et le commit d'un déploiement (`deployments get`). */
const SCAN_PAGES = 5

/**
 * Un nombre de secondes positif, ou une erreur d'usage.
 * @param {import("../command.js").Values[string]} value
 * @param {number} fallback
 * @param {string} name
 */
function seconds(value, fallback, name) {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) throw usageError(`--${name} attend un nombre de secondes positif (reçu : ${value}).`)
  return number
}

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))

export class DeploymentsGetCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments get",
      effect: "read",
      summary: "Montre un déploiement : état, cible, adresse, branche, commit, date, erreur. Avec --wait, attend la fin du build.",
      args: [{ name: "id", description: "identifiant du déploiement (`basalte deployments list`)" }],
      options: {
        wait: { type: "boolean", description: "attend qu'il soit prêt ou en échec ; code 1 en échec ou au délai dépassé", mcp: false },
        interval: { type: "string", description: "avec --wait : secondes entre deux lectures (défaut : 5)", mcp: false },
        timeout: { type: "string", description: "avec --wait : attente la plus longue, en secondes (défaut : 900)", mcp: false },
      },
      examples: ["basalte deployments get <id> --project mon-site", "basalte deployments get <id> --wait --timeout 600 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const interval = seconds(values.interval, 5, "interval") * 1000
    const timeout = seconds(values.timeout, 900, "timeout")
    const client = this.client(ctx, values)
    const { output } = ctx
    let state = /** @type {State} */ (await client.state(id))
    if (values.wait) {
      const deadline = Date.now() + timeout * 1000
      for (let seen = ""; !state.done; state = /** @type {State} */ (await client.state(id))) {
        if (state.status !== seen && !output.json) output.info(`${state.id} : ${state.status}`)
        seen = state.status
        if (Date.now() + interval > deadline)
          throw new BasalteError("wait_timeout", `${state.id} toujours ${state.status} après ${timeout} s d'attente.`, {
            remedy: "Relance avec un --timeout plus long, ou suis le journal : `basalte logs <id> --follow`.",
          })
        await sleep(interval)
      }
    }

    // La route d'un déploiement ne rend ni la branche, ni le commit, ni la production : ils viennent de la liste.
    const listed = await findListed(client, state.id)
    if (!listed && !output.json)
      output.info(`Branche et commit inconnus : ${state.id} n'est pas parmi les ${SCAN_PAGES * 100} derniers déploiements.`)
    const deployment = { ...state, production: listed?.production ?? null, branch: listed?.branch ?? null, commitSha: listed?.commitSha ?? null }
    /** @type {[string, string][]} */
    const rows = [
      ["id", deployment.id],
      ["état", deployment.status],
      ["cible", `${deployment.target}${deployment.production ? ", en ligne" : ""}`],
      ["adresse", deployment.url],
      ["branche", deployment.branch ?? "inconnue"],
      ["commit", deployment.commitSha ?? "inconnu"],
      ["créé", day(deployment.createdAt)],
      ...(deployment.errorMessage ? /** @type {[string, string][]} */ ([["erreur", deployment.errorMessage]]) : []),
    ]
    output.result(deployment, rows.map(([key, value]) => `${key.padEnd(8)} ${value}`).join("\n"))
    return values.wait && deployment.status !== "ready" ? EXIT.error : EXIT.ok
  }
}

/**
 * Le déploiement dans les `SCAN_PAGES` premières pages de la liste, ou `undefined`.
 * @param {import("../api.js").Client} client
 * @param {string} id
 * @returns {Promise<Deployment | undefined>}
 */
async function findListed(client, id) {
  /** @type {string | undefined} */
  let cursor
  for (let page = 0; page < SCAN_PAGES; page++) {
    const { data, has_more, next_cursor } = /** @type {{ data: Deployment[], has_more: boolean, next_cursor: string | null }} */ (
      await client.deployments({ limit: "100", cursor })
    )
    const found = data.find((d) => d.id === id)
    if (found || !has_more || !next_cursor) return found
    cursor = next_cursor
  }
  return undefined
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
