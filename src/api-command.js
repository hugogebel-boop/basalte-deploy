// Mère des commandes qui parlent à l'API par clé d'un module (`host`, `mail`, `status`) : l'option --api, la clé du
// module et le client sous `/api/v1/<module>`. `ProjectCommand` y ajoute le projet de Déploiements (`resolveProject` de link.js) et le
// client de l'API de build. Une fille ne définit que `run`. Ici aussi, ce que plusieurs familles partagent : la
// pagination, l'argument `<id>`, la suppression confirmée.

import { ApiError, createClient, createHttp, DEFAULT_API } from "./api.js"
import { Command, stringOf } from "./command.js"
import { resolveProject } from "./link.js"
import { confirm, YES } from "./stdin.js"
import { requireToken } from "./token.js"

export class ApiCommand extends Command {
  /**
   * @param {"host" | "mail" | "status"} product
   * @param {ConstructorParameters<typeof Command>[0]} spec
   */
  constructor(product, spec) {
    const api = { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API", mcp: false }
    super({ ...spec, options: { ...spec.options, api: /** @type {import("./command.js").OptionSpec} */ (api) } })
    this.product = product
  }

  /**
   * La clé et l'adresse, lues après la validation des options : une erreur d'usage passe avant. Déploiements lit
   * BASALTE_TOKEN, comme `basalte deploy` ; E-mails et Surveillance, leur variable d'abord.
   * @param {import("./command.js").Context} ctx
   * @param {import("./command.js").Values} values
   */
  access(ctx, values) {
    const { token } = requireToken(ctx.env, this.product === "host" ? undefined : this.product)
    return { token, api: this.apiOf(ctx, values), userAgent: "basalte", trace: ctx.output.trace }
  }

  /** L'adresse de l'API. @param {import("./command.js").Context} ctx @param {import("./command.js").Values} values */
  apiOf(ctx, values) {
    return stringOf(values.api) ?? ctx.env.BASALTE_API ?? DEFAULT_API
  }

  /**
   * Le client du module. Surveillance : un refus 403 vient toujours d'une clé « Lecture » (écriture, domaine, abonnés,
   * clés), le remède le dit pour chaque appel.
   * @param {import("./command.js").Context} ctx
   * @param {import("./command.js").Values} values
   * @returns {ReturnType<typeof createHttp>}
   */
  http(ctx, values) {
    const call = createHttp({ ...this.access(ctx, values), base: `/api/v1/${this.product}` })
    if (this.product !== "status") return call
    return (path, request) => withKeyRemedy(call(path, request), FULL_KEY.status)
  }
}

/** @typedef {Record<string, import("./command.js").OptionSpec>} Options */

/**
 * Pagination d'une liste : E-mails rend la page suivante par `--after`, Surveillance et Déploiements par `--cursor`.
 * @param {"after" | "cursor"} next
 * @returns {Options}
 */
export const paging = (next) => ({
  limit: { type: "string", description: "nombre d'éléments par page, de 1 à 100" },
  [next]: { type: "string", description: "curseur de la page suivante, donné par la page précédente" },
})

/** L'argument `<id>` d'une commande. @param {string} description */
export const idArg = (description) => [{ name: "id", description }]

/**
 * Retrait d'une ressource par `DELETE <chemin>/{id}` : confirmation (ou `--yes`), puis une phrase. Contacts et
 * webhooks d'E-mails, moniteurs de Surveillance.
 */
export class DeleteCommand extends ApiCommand {
  /**
   * @param {"mail" | "status"} product
   * @param {{ name: string, path: string, what: string, list: string, remedy?: string }} spec `what` : « le contact »,
   *   `list` : la commande qui donne les identifiants, `remedy` : ce qu'un refus 403 de la clé demande
   */
  constructor(product, spec) {
    super(product, {
      name: spec.name,
      effect: "destructive",
      summary: `Supprime ${spec.what}, sans retour possible (DELETE /api/v1/${product}${spec.path}/{id}).`,
      args: idArg(`identifiant (\`basalte ${spec.list}\`)`),
      options: { yes: YES },
      examples: [`basalte ${spec.name} <id>`, `basalte ${spec.name} <id> --yes --json`],
    })
    this.path = spec.path
    this.what = spec.what
    this.remedy = spec.remedy
  }

  /** @param {import("./command.js").Context} ctx @param {import("./command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Supprimer ${this.what} ${id} ? C'est sans retour.`, this.name)
    // Rejouée après une panne, la suppression répondrait 404 : seul un 429 se rejoue.
    const call = http(`${this.path}/${encodeURIComponent(id)}`, { method: "DELETE", retry: "refused" })
    const done = /** @type {Record<string, unknown>} */ (await (this.remedy ? withKeyRemedy(call, this.remedy) : call))
    ctx.output.done(done, `${id} supprimé.`)
    return 0
  }
}

/**
 * Ce qu'une clé ne peut pas faire, et la clé qu'il faut. Déploiements : la clé d'un dépôt (celle que Basalte pose dans
 * GitHub) et une clé « Déployer » reçoivent 403 sur ces gestes. E-mails : une clé d'envoi reçoit 403 hors de l'envoi.
 * Surveillance : une clé « Lecture » reçoit 403 sur toute écriture, et sur le domaine, les abonnés et les clés.
 */
export const FULL_KEY = {
  full: "Il faut une clé d'accès complet : `basalte login` puis choisis « Accès complet ». Une clé de dépôt ou une clé « Déployer » ne fait pas ce geste.",
  deploy: "Il faut une clé « Déployer » ou d'accès complet : `basalte login`. La clé d'un dépôt ne fait pas ce geste.",
  mail: "Il faut une clé d'E-mails d'accès complet : `basalte login` puis choisis « Accès complet », ou pose-la dans BASALTE_MAIL_TOKEN. Une clé d'envoi ne fait pas ce geste.",
  status: "Il faut une clé de Surveillance « Écriture » : `basalte login` puis choisis « Écriture », ou pose-la dans BASALTE_STATUS_TOKEN. Une clé « Lecture » ne fait pas ce geste.",
}

/**
 * Un appel dont le refus 403 vient de la clé : le remède dit quelle clé prendre.
 * @template T
 * @param {Promise<T>} call
 * @param {string} [remedy] `FULL_KEY.full` par défaut
 * @returns {Promise<T>}
 */
export async function withKeyRemedy(call, remedy = FULL_KEY.full) {
  try {
    return await call
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) error.remedy = remedy
    throw error
  }
}

const PROJECT = /** @type {import("./command.js").OptionSpec} */ ({
  type: "string",
  description: "identifiant ou slug du projet, à défaut celui de `basalte link`",
  env: "BASALTE_PROJECT",
})

export class ProjectCommand extends ApiCommand {
  /** @param {ConstructorParameters<typeof Command>[0]} spec */
  constructor(spec) {
    super("host", { ...spec, options: { project: PROJECT, ...spec.options } })
  }

  /** Le client du projet. @param {import("./command.js").Context} ctx @param {import("./command.js").Values} values */
  client(ctx, values) {
    const project = resolveProject(ctx, { flag: stringOf(values.project), dir: ctx.cwd, api: this.apiOf(ctx, values), name: this.name })
    return createClient({ ...this.access(ctx, values), project })
  }
}
