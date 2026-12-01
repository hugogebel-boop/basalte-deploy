// Mère des commandes qui parlent à l'API par clé d'un module (`host`, `mail`, `status`, `analytics`, `docs`) : l'option
// --api, la clé du module et le client sous `/api/v1/<module>`. `ProjectCommand` y ajoute le projet de Déploiements
// (`resolveProject` de link.js) et le client de l'API de build ; `OrgCommand`, la clé de n'importe quel module pour
// `/api/v1/org`. Une fille ne définit que `run`. Ici aussi, ce que plusieurs familles partagent : la pagination,
// l'argument `<id>`, la suppression confirmée.

import { ApiError, createClient, createHttp, DEFAULT_API } from "./api.js"
import { Command, stringOf } from "./command.js"
import { BasalteError, EXIT, usageError } from "./errors.js"
import { checkKey } from "./key-check.js"
import { resolveProject } from "./link.js"
import { ask, canAsk, confirm, YES } from "./stdin.js"
import { findLink } from "./link.js"
import { isPersonal, KEY_MODULES, keysByModule, noOrganization, organizationFor, requireToken, tokenVariable } from "./token.js"

/** @typedef {"host" | "mail" | "status" | "analytics" | "docs" | "org"} Product */

export class ApiCommand extends Command {
  /**
   * @param {Product} product
   * @param {ConstructorParameters<typeof Command>[0]} spec
   */
  constructor(product, spec) {
    const api = { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API", mcp: false }
    super({ ...spec, options: { ...spec.options, api: /** @type {import("./command.js").OptionSpec} */ (api), org: ORG } })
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
    return { token, api: this.apiOf(ctx, values), userAgent: "basalte", trace: ctx.output.trace, ...organizationOf(ctx, values, token) }
  }

  /** L'adresse de l'API. @param {import("./command.js").Context} ctx @param {import("./command.js").Values} values */
  apiOf(ctx, values) {
    return stringOf(values.api) ?? ctx.env.BASALTE_API ?? DEFAULT_API
  }

  /**
   * Le client du module. Surveillance, Statistiques et Documentation : un refus 403 vient toujours de l'accès de la clé
   * (une clé « Lecture » qui écrit), le remède le dit pour chaque appel.
   * @param {import("./command.js").Context} ctx
   * @param {import("./command.js").Values} values
   * @returns {ReturnType<typeof createHttp>}
   */
  http(ctx, values) {
    const call = createHttp({ ...this.access(ctx, values), base: `/api/v1/${this.product}` })
    const product = this.product
    const remedy = product === "status" || product === "analytics" || product === "docs" ? FULL_KEY[product] : undefined
    if (!remedy) return call
    return (path, request) => withKeyRemedy(call(path, request), remedy)
  }
}

/** Option `--org` de toute commande de l'API : l'organisation d'un jeton personnel. */
const ORG = /** @type {import("./command.js").OptionSpec} */ ({
  type: "string",
  description: "organisation (slug ou identifiant) d'un jeton personnel ; défaut : BASALTE_ORG, le lien du dossier, puis `basalte switch`",
  env: "BASALTE_ORG",
  // Absente des outils de `basalte mcp` : l'agent prend BASALTE_ORG ou l'organisation par défaut (`basalte switch`).
  mcp: false,
})

/**
 * L'organisation à envoyer avec un jeton personnel, ou rien pour une clé de module (elle porte la sienne).
 * @param {import("./command.js").Context} ctx
 * @param {import("./command.js").Values} values
 * @param {string} token
 * @returns {{ organization?: string }}
 */
export function organizationOf(ctx, values, token) {
  if (!isPersonal(token)) return {}
  let linked
  try {
    linked = findLink(ctx.cwd)?.organization
  } catch {
    linked = undefined // un lien illisible ne bloque que les commandes qui lisent le projet
  }
  const organization = organizationFor(ctx.env, stringOf(values.org), linked)
  if (!organization) throw noOrganization()
  if (!ctx.output.json) ctx.output.trace(`organisation ${organization}`)
  return { organization }
}

/** Option `--module` des commandes `org` et `billing`. */
const MODULE = /** @type {import("./command.js").OptionSpec} */ ({
  type: "string",
  description: "n'essaie que la clé de ce module : host, mail, status, analytics ou docs",
  mcp: false,
})

/** Ce que demande un refus 403 de chaque clé, pour `org` et pour `billing`. */
const SCOPE_REMEDY = {
  org: "Aucune de tes clés ne peut lire l'organisation. Reconnecte-toi avec `basalte login`, choisis l'accès complet et coche « Lire l'organisation ».",
  billing: "Aucune de tes clés ne peut lire la facturation. Reconnecte-toi avec `basalte login`, choisis l'accès complet et coche « Lire la facturation ».",
}

/**
 * Mère des commandes `org` et `billing` : `/api/v1/org` et `/api/v1/org/billing`, en lecture seule. Ces routes
 * demandent une clé qui porte `org.read` ou `billing.read`, cochés à sa création. Avec plusieurs clés, la CLI le
 * demande d'abord à `GET /api/v1/whoami` et met devant celles qui lisent ; puis elle les essaie dans cet ordre (sinon
 * celui de `KEY_MODULES`, `keysByModule`), passe à la suivante sur un 403 et garde la première acceptée pour la suite
 * de la commande. `--module` n'en essaie qu'une, sans appel de plus.
 */
export class OrgCommand extends ApiCommand {
  /** @param {"org" | "billing"} family @param {ConstructorParameters<typeof Command>[0]} spec */
  constructor(family, spec) {
    super("org", { ...spec, options: { ...spec.options, module: MODULE } })
    this.family = family
  }

  /**
   * @param {import("./command.js").Context} ctx
   * @param {import("./command.js").Values} values
   * @returns {ReturnType<typeof createHttp>}
   */
  http(ctx, values) {
    const base = this.family === "org" ? "/api/v1/org" : "/api/v1/org/billing"
    const api = this.apiOf(ctx, values)
    // Un jeton personnel lit l'organisation et la facturation de toute organisation dont la personne est admin.
    const personal = stringOf(values.module) ? undefined : keysByModule(ctx.env).find((key) => isPersonal(key.token))
    if (personal) return createHttp({ ...this.access(ctx, values), token: personal.token, base })
    const found = orgKeys(ctx.env, stringOf(values.module))
    const flag = this.family === "org" ? "org_reads" : "billing_reads"
    /** @type {{ module: string, call: ReturnType<typeof createHttp> }[] | undefined} */
    let keys
    let first = 0
    return async (path, request) => {
      // Plusieurs clés : celles que `GET /api/v1/whoami` dit lire l'organisation (ou la facturation) passent devant,
      // une seule fois par commande. Une clé qui n'a pas pu être vérifiée garde sa place. --module : une clé, aucun appel.
      if (!keys) {
        const checks = found.length > 1 ? await Promise.all(found.map(({ token }) => checkKey({ token, api, trace: ctx.output.trace }))) : []
        const reads = found.filter((_, index) => {
          const check = checks[index]
          return check?.status === "valid" && check.whoami[flag]
        })
        keys = [...reads, ...found.filter((key) => !reads.includes(key))].map(({ module, token }) => ({
          module,
          call: createHttp({ token, api, userAgent: "basalte", trace: ctx.output.trace, base }),
        }))
      }
      /** @type {unknown} */
      let refused
      for (let index = first; index < keys.length; index++) {
        const { module, call } = /** @type {(typeof keys)[number]} */ (keys[index])
        // Le module seulement, jamais la clé.
        ctx.output.trace(`clé essayée : ${module}`)
        try {
          const answer = await call(path, request)
          first = index
          return answer
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 403)) throw error
          refused = error
        }
      }
      if (refused instanceof ApiError) refused.remedy = SCOPE_REMEDY[this.family]
      throw refused
    }
  }
}

/**
 * Les clés à essayer pour l'organisation : celle de `--module` seule (avec le repli de `findToken` sur
 * BASALTE_TOKEN), sinon toutes celles de `keysByModule`. Aucune : code 3.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} [module]
 * @returns {{ module: string, token: string }[]}
 */
export function orgKeys(env, module) {
  if (module !== undefined && !Object.hasOwn(KEY_MODULES, module))
    throw usageError(`Module inconnu : ${module}.`, `Donne --module ${Object.keys(KEY_MODULES).join(", ")}.`)
  if (module) return [{ module, token: requireToken(env, module === "host" ? undefined : module).token }]
  const keys = keysByModule(env)
  if (keys.length) return keys
  throw new BasalteError("auth_missing", "Aucune clé trouvée.", {
    remedy: `Pose une clé dans ${Object.keys(KEY_MODULES).map(tokenVariable).join(", ")}, ou connecte-toi : \`basalte login\`.`,
    exit: EXIT.auth,
  })
}

/** @typedef {Record<string, import("./command.js").OptionSpec>} Options */

/**
 * Pagination d'une liste : E-mails rend la page suivante par `--after`, Surveillance et Déploiements par `--cursor`.
 * `before` : la liste d'E-mails remonte aussi vers les plus récents (`--before <id>`), hors des outils MCP.
 * @param {"after" | "cursor"} next
 * @param {{ before?: boolean }} [more]
 * @returns {Options}
 */
export const paging = (next, { before = false } = {}) => ({
  limit: { type: "string", description: "nombre d'éléments par page, de 1 à 100" },
  [next]: { type: "string", description: "curseur de la page suivante, donné par la page précédente" },
  ...(before ? { before: BEFORE } : {}),
})

const BEFORE = /** @type {import("./command.js").OptionSpec} */ ({
  type: "string",
  description: "identifiant d'un élément de la liste : rend ceux qui le précèdent dans la liste (page précédente)",
  mcp: false,
})

/**
 * La requête d'une liste paginée par `after` et `before` : `limit`, `after`, `before`. Les deux ensemble : code 2.
 * @param {import("./command.js").Values} values
 */
export function pageQuery(values) {
  const after = stringOf(values.after)
  const before = stringOf(values.before)
  if (after !== undefined && before !== undefined) throw usageError("Donne --after ou --before, pas les deux.")
  return { limit: stringOf(values.limit), after, before }
}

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
  analytics:
    "Il faut une clé de Statistiques « Lecture et écriture » : `basalte login --module analytics` puis choisis « Lecture et écriture », ou pose-la dans BASALTE_ANALYTICS_TOKEN. Une clé « Lecture » ne fait pas ce geste.",
  docs: "Il faut une clé de Documentation « Lecture et écriture » (« Synchroniser » suffit pour sync et la mise en route) : `basalte login --module docs`, ou pose-la dans BASALTE_DOCS_TOKEN. Une clé « Lecture » ne fait pas ce geste.",
}

/**
 * Une suppression qui demande de recopier un nom, comme la console (slug d'un projet, domaine d'un site, nom d'une
 * doc). Hors terminal : `--yes` et `--confirm <valeur>`, sinon erreur d'usage avant tout appel. Dans un terminal : `read`
 * lit la ressource et rend la valeur attendue et l'avertissement, puis la personne la tape. Rend la valeur à envoyer
 * dans `confirm` ; le serveur la compare et refuse si elle diffère.
 * @param {import("./command.js").Context} ctx
 * @param {import("./command.js").Values} values
 * @param {{ command: string, what: string, label: string, mismatch: string, usage: string,
 *   read: () => Promise<{ expected: string, warning: string }> }} spec `what` : « un projet », `label` : « le slug du
 *   projet », `mismatch` : « Slug différent »
 */
export async function typedConfirmation(ctx, values, spec) {
  const given = stringOf(values.confirm)
  if (values.yes && given) return given
  if (!canAsk(ctx))
    throw usageError(`Supprimer ${spec.what} ne se rattrape pas. Hors terminal, donne --yes et --confirm <${spec.label.replace(/^l[ea] /, "")}>.`, spec.usage)
  const { expected, warning } = await spec.read()
  ctx.output.info(warning)
  const answer = await ask(ctx, `Tape ${spec.label} pour confirmer (${expected}) : `)
  if (answer !== expected) throw usageError(`${spec.mismatch} : rien n'a changé.`, `Relance \`basalte ${spec.command}\`.`)
  return answer
}

/** Options `--confirm` et `--yes` d'une suppression confirmée par un nom recopié. @param {string} label */
export const typedOptions = (label) => ({
  confirm: /** @type {import("./command.js").OptionSpec} */ ({ type: "string", description: `${label}, recopié (obligatoire hors terminal)` }),
  yes: YES,
})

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
