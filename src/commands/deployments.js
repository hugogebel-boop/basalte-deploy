// Famille `deployments` : les déploiements d'un projet, `/api/v1/host/projects/:project/deployments…` et `/rollback…`
// (contrat : `shared/host/build.openapi.json` du module `id`). Projets : `projects.js`.

import { FULL_KEY, ProjectCommand, withKeyRemedy } from "../api-command.js"
import { stringOf } from "../command.js"
import { EXIT, usageError } from "../errors.js"
import { align } from "../output.js"
import { ask, canAsk, confirm, YES } from "../stdin.js"
import { pollUntil, waitOptions, waitPlan } from "../wait.js"

/**
 * @typedef {{ id: string, url: string, target: string, status: string, done: boolean, createdAt: number,
 *   readyAt: number | null, errorMessage: string | null }} State `GET …/deployments/:id`
 * @typedef {State & { production: boolean, branch: string | null, commitSha: string | null }} Deployment un élément
 *   de `GET …/deployments`
 */

const day = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ")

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

const WAIT = { interval: 5, timeout: 900 }

/**
 * Relit un déploiement jusqu'à la fin de son build (`--wait`).
 * @param {import("../command.js").Context} ctx
 * @param {import("../api.js").Client} client
 * @param {Deployment} first
 * @param {ReturnType<typeof waitPlan>} plan
 */
const waitDone = (ctx, client, first, plan) =>
  pollUntil({
    first,
    read: async () => /** @type {Deployment} */ (await client.state(first.id)),
    done: (state) => state.done,
    label: (state) => `${state.id} : ${state.status}`,
    late: (state) => `${state.id} toujours ${state.status}`,
    ...plan,
    deadline: plan.deadline(),
    output: ctx.output,
    remedy: "Relance avec un --timeout plus long, ou suis le journal : `basalte logs <id> --follow`.",
  })

export class DeploymentsGetCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments get",
      effect: "read",
      summary: "Montre un déploiement : état, cible, adresse, branche, commit, date, erreur. Avec --wait, attend la fin du build.",
      args: [{ name: "id", description: "identifiant du déploiement (`basalte deployments list`)" }],
      options: waitOptions("qu'il soit prêt ou en échec", WAIT),
      examples: ["basalte deployments get <id> --project mon-site", "basalte deployments get <id> --wait --timeout 600 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const plan = waitPlan(values, WAIT)
    const client = this.client(ctx, values)
    let state = /** @type {Deployment} */ (await client.state(id))
    if (values.wait) state = await waitDone(ctx, client, state, plan)
    showDeployment(ctx, state)
    return values.wait && state.status !== "ready" ? EXIT.error : EXIT.ok
  }
}

/**
 * Un déploiement, une ligne par champ ; la branche, le commit et la production quand la réponse les porte.
 * @param {import("../command.js").Context} ctx
 * @param {State & Partial<Deployment>} deployment
 */
function showDeployment(ctx, deployment) {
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
  ctx.output.result(deployment, rows.map(([key, value]) => `${key.padEnd(8)} ${value}`).join("\n"))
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
    const client = this.client(ctx, values)
    // Dans un terminal, sans --to ni --yes : la version se choisit dans la liste. Ailleurs, rien ne change.
    const to = stringOf(values.to) ?? (canAsk(ctx) && !values.yes ? await chooseTarget(ctx, client) : undefined)
    await confirm(ctx, values, `Remettre en production ${to ?? "la version précédente"} ?`, this.name)
    const state = /** @type {Deployment} */ (await client.rollback(to ? { deployment: to } : {}))
    ctx.output.result(state, state.url)
    return 0
  }
}

/** Une version, en une ligne. @param {Deployment} d */
const versionRow = (d) => [d.id, day(d.createdAt), d.status, d.production ? "en ligne" : "", d.branch ?? "", d.url]

/**
 * Montre les versions de retour possibles et demande laquelle ; Entrée garde la précédente (`undefined`). Avec une
 * seule version, pas de question.
 * @param {import("../command.js").Context} ctx
 * @param {import("../api.js").Client} client
 */
async function chooseTarget(ctx, client) {
  const { data } = /** @type {{ data: Deployment[] }} */ (await client.rollbackTargets())
  const choices = data.filter((d) => !d.production)
  if (choices.length < 2) return undefined
  align(choices.map(versionRow)).forEach((line, index) => ctx.output.info(`  ${String(index + 1).padStart(2)}  ${line}`))
  const answer = await ask(ctx, "Version à remettre (numéro ou identifiant ; Entrée : la précédente) : ")
  if (!answer) return undefined
  const chosen = choices[Number(answer) - 1] ?? choices.find((d) => d.id === answer)
  if (!chosen) throw usageError(`Choix inconnu : ${answer}. Rien n'a changé.`, "Relance `basalte deployments rollback`.")
  return chosen.id
}

export class RollbackTargetsCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments rollback-targets",
      effect: "read",
      summary: "Liste les versions de production prêtes vers lesquelles revenir, les dix plus récentes (GET …/rollback-targets).",
      examples: ["basalte deployments rollback-targets --project mon-site", "basalte deployments rollback-targets --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: Deployment[] }} */ (await this.client(ctx, values).rollbackTargets())
    ctx.output.list(page, page.data.map(versionRow), "")
    return EXIT.ok
  }
}

const DEPLOYMENT = [{ name: "id", description: "identifiant du déploiement (`basalte deployments list`)" }]

export class CancelCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments cancel",
      effect: "write",
      summary: "Annule un build en file ou en cours (POST …/deployments/{id}/cancel).",
      args: DEPLOYMENT,
      examples: ["basalte deployments cancel <id> --project mon-site", "basalte deployments cancel <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const state = /** @type {State} */ (await withKeyRemedy(this.client(ctx, values).cancel(id), FULL_KEY.deploy))
    ctx.output.done(state, `${state.id} : ${state.status}.`)
    return EXIT.ok
  }
}

export class RedeployCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments redeploy",
      effect: "write",
      summary:
        "Relance un déploiement : la même branche rebâtie dans GitHub Actions si le projet a un dépôt, sinon les mêmes fichiers republiés. Écrit l'adresse du nouveau déploiement (POST …/deployments/{id}/redeploy).",
      args: DEPLOYMENT,
      options: waitOptions("qu'il soit prêt ou en échec", WAIT),
      examples: ["basalte deployments redeploy <id> --project mon-site", "basalte deployments redeploy <id> --wait --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const plan = waitPlan(values, WAIT)
    const client = this.client(ctx, values)
    const result = /** @type {{ kind: "deployment" | "dispatched", deployment: State | null }} */ (
      await withKeyRemedy(client.redeploy(id), FULL_KEY.deploy)
    )
    const { output } = ctx
    if (!result.deployment) {
      // Le build part dans GitHub Actions : le déploiement n'existe pas encore, rien à attendre ici.
      output.done(result, "Build lancé dans GitHub Actions. Le nouveau déploiement paraîtra dans `basalte deployments list`.")
      return EXIT.ok
    }
    if (!values.wait) {
      if (!output.json) output.info(`Déploiement ${result.deployment.id} créé.`)
      output.result(result, result.deployment.url)
      return EXIT.ok
    }
    const state = await waitDone(ctx, client, /** @type {Deployment} */ (result.deployment), plan)
    showDeployment(ctx, state)
    return state.status === "ready" ? EXIT.ok : EXIT.error
  }
}

export class DeploymentDeleteCommand extends ProjectCommand {
  constructor() {
    super({
      name: "deployments delete",
      effect: "destructive",
      summary: "Supprime un déploiement et son adresse, sans retour possible ; la production en ligne et un build en cours sont refusés (DELETE …/deployments/{id}).",
      args: DEPLOYMENT,
      options: { yes: YES },
      examples: ["basalte deployments delete <id> --project mon-site", "basalte deployments delete <id> --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const client = this.client(ctx, values)
    await confirm(ctx, values, `Supprimer le déploiement ${id} ? Son adresse ne répondra plus. Rien ne le rendra.`, this.name)
    const done = /** @type {{ id: string, deleted: true }} */ (await withKeyRemedy(client.removeDeployment(id)))
    ctx.output.done(done, `${id} supprimé.`)
    return EXIT.ok
  }
}
