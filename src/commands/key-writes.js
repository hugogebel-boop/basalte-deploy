// Créer et révoquer une clé d'API de chaque module, réservé à l'équipe HGDC : `POST /api/v1/<module>/keys`,
// `DELETE /api/v1/<module>/keys/:id` (routes `staff` du module `id` de basalte, `convex/lib/staffKeys.ts`, ADR 0030).
// Seul le jeton personnel d'un compte de l'équipe y passe (`basalte login`, sans --module), admin de l'organisation
// visée (--org). Mêmes choix et plafonds que la console. La clé créée est une clé ordinaire au nom de la personne :
// elle sort une seule fois, sur stdout, jamais dans un message ni dans `--debug`. Déploiements garde sa révocation
// (`keys revoke`, `keys.js`), ouverte à toute clé d'accès complet.

import { stringOf } from "../command.js"
import { BasalteError, EXIT, usageError } from "../errors.js"
import { allOf } from "../options.js"
import { confirm, YES } from "../stdin.js"
import { StaffWriteCommand } from "./billing-writes.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/** @typedef {import("../command.js").OptionSpec} OptionSpec */
/** @typedef {"host" | "mail" | "status" | "analytics" | "docs"} Module */

/** Le module dans une phrase : « clé d'API d'E-mails ». */
const OF = /** @type {Record<Module, string>} */ ({
  host: "de Déploiements",
  mail: "d'E-mails",
  status: "de Surveillance",
  analytics: "de Statistiques",
  docs: "de Documentation",
})

/** La famille de la commande : `keys` pour Déploiements, `<module> keys` sinon. @param {Module} module */
const family = (module) => (module === "host" ? "keys" : `${module} keys`)

const LIFETIMES = ["30", "90", "365", "never"]

/** Options communes à toutes les créations. @type {Record<string, OptionSpec>} */
const COMMON = {
  name: { type: "string", description: "nom de la clé, 60 caractères au plus (obligatoire)" },
  expires: { type: "string", description: "durée : 30, 90 (défaut), 365 jours ou never" },
  "read-org": { type: "boolean", description: "case « Lire l'organisation » (accès complet seulement)" },
  "read-billing": { type: "boolean", description: "case « Lire la facturation » (accès complet seulement)" },
}

/** Une valeur parmi `allowed`, ou une erreur d'usage. @param {string} value @param {readonly string[]} allowed @param {string} flag */
function oneOf(value, allowed, flag) {
  if (!allowed.includes(value)) throw usageError(`${flag} attend ${allowed.join(", ")} (reçu : ${value}).`)
  return value
}

/** La durée en jours, `null` pour jamais. @param {Values} values */
function lifetimeOf(values) {
  const raw = oneOf(stringOf(values.expires) ?? "90", LIFETIMES, "--expires")
  return raw === "never" ? null : Number(raw)
}

/** Les cases cochées seulement : une case absente n'est pas envoyée. @param {Values} values */
const readsOf = (values) => ({
  ...(values["read-org"] ? { org: true } : {}),
  ...(values["read-billing"] ? { billing: true } : {}),
})

/** Le nom, obligatoire. @param {Values} values */
function nameOf(values) {
  const name = stringOf(values.name)?.trim()
  if (!name) throw usageError("Donne un nom à la clé : --name.")
  return name
}

/** Accès proposés par chaque console, et le corps qu'ils donnent. */
const ACCESS = {
  mail: { full: "full_access", send: "sending_access" },
  status: { read: "read", write: "write" },
  analytics: { read: "read", write: "write" },
  docs: { read: "read", sync: "sync", write: "write" },
}

class KeysCreateCommand extends StaffWriteCommand {
  /**
   * @param {Module} module
   * @param {{ summary: string, options: Record<string, OptionSpec>, examples: string[],
   *   body: (values: Values, http: (path: string, request?: import("../api.js").RequestOptions) => Promise<unknown>) => Promise<Record<string, unknown>> }} spec
   */
  constructor(module, spec) {
    super(
      {
        name: `${family(module)} create`,
        summary: `${spec.summary} La clé s'affiche une seule fois, sur stdout. Équipe HGDC seulement (POST /api/v1/${module}/keys).`,
        options: { ...spec.options, ...COMMON },
        examples: spec.examples,
      },
      `/api/v1/${module}`,
    )
    this.module = module
    this.body = spec.body
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const name = nameOf(values)
    const http = this.http(ctx, values)
    const body = { name, ...(await this.body(values, http)), ...readsOf(values) }
    const created = /** @type {{ id: string, key: string }} */ (await http("/keys", { method: "POST", json: body }))
    ctx.output.info(`Clé ${OF[this.module]} « ${name} » créée (${created.id}). Copie-la maintenant : elle ne s'affichera plus.`)
    ctx.output.result({ id: created.id, key: created.key }, created.key)
    return EXIT.ok
  }
}

const HOST_SCOPES = ["read", "deploy", "env_read", "env_write", "domains", "write"]

const hostCreate = () =>
  new KeysCreateCommand("host", {
    summary: "Crée une clé d'API de Déploiements : droits (accès complet par défaut), durée, lectures de l'organisation, ou une clé limitée à un projet (droits d'un dépôt par défaut).",
    options: {
      scope: { type: "string", multiple: true, description: `droit, répétable : ${HOST_SCOPES.join(", ")} (défaut : write, l'accès complet)` },
      project: { type: "string", description: "slug d'un projet : la clé ne sert que pour lui (deploy et env_read par défaut)" },
    },
    examples: [
      "basalte keys create --org kfisa --name CI --read-org",
      "basalte keys create --org kfisa --name \"Dépôt du site\" --project site --expires 365",
    ],
    body: async (values) => {
      const scopes = allOf(values, "scope")?.map((scope) => `host:${oneOf(scope, HOST_SCOPES, "--scope")}`)
      const project = stringOf(values.project)
      const days = lifetimeOf(values)
      return { ...(scopes ? { scopes } : {}), ...(project ? { project } : {}), expiresInDays: days }
    },
  })

/**
 * Le domaine d'envoi désigné par son identifiant ou son nom, parmi ceux de l'organisation.
 * @param {(path: string) => Promise<unknown>} http
 * @param {string} wanted
 */
async function domainIdOf(http, wanted) {
  const { data } = /** @type {{ data: { id: string, name: string }[] }} */ (await http("/domains"))
  const found = data.find((domain) => domain.id === wanted || domain.name === wanted.toLowerCase())
  if (!found)
    throw new BasalteError("not_found", `Aucun domaine d'envoi ${wanted} dans cette organisation.`, { exit: EXIT.notFound, remedy: "Lance `basalte mail domains list`." })
  return found.id
}

const mailCreate = () =>
  new KeysCreateCommand("mail", {
    summary: "Crée une clé d'API d'E-mails : accès complet, ou envoi seulement (limitée à un domaine d'envoi si --domain).",
    options: {
      access: { type: "string", description: "full (accès complet) ou send (envoi seulement) ; obligatoire" },
      domain: { type: "string", description: "domaine d'envoi (nom ou identifiant) d'une clé d'envoi" },
    },
    examples: ["basalte mail keys create --org kfisa --name Formulaire --access send --domain kfisa.ch", "basalte mail keys create --org kfisa --name Lettre --access full --json"],
    body: async (values, http) => {
      const access = oneOf(stringOf(values.access) ?? "", Object.keys(ACCESS.mail), "--access")
      const domain = stringOf(values.domain)
      if (domain && access !== "send") throw usageError("--domain ne vaut que pour une clé d'envoi (--access send).")
      const days = lifetimeOf(values)
      return {
        permission: ACCESS.mail[/** @type {"full" | "send"} */ (access)],
        ...(domain ? { domainId: await domainIdOf(http, domain) } : {}),
        expiresInDays: days,
      }
    },
  })

/** Surveillance, Statistiques, Documentation : un accès proposé et une durée. @param {"status" | "analytics" | "docs"} module */
const accessCreate = (module) => {
  const choices = Object.keys(ACCESS[module])
  return new KeysCreateCommand(module, {
    summary: `Crée une clé d'API ${OF[module]} : ${choices.join(", ")} (lecture et écriture : write, seul à lire l'organisation).`,
    options: { access: { type: "string", description: `${choices.join(", ")} ; obligatoire` } },
    examples: [`basalte ${module} keys create --org kfisa --name Tableau --access read`, `basalte ${module} keys create --org kfisa --name CI --access write --read-org`],
    body: async (values) => {
      const access = oneOf(stringOf(values.access) ?? "", choices, "--access")
      const days = lifetimeOf(values)
      return module === "status" ? { scope: access, lifetimeDays: days } : { access, lifetimeDays: days }
    },
  })
}

class KeysRevokeStaffCommand extends StaffWriteCommand {
  /** @param {Exclude<Module, "host">} module */
  constructor(module) {
    super(
      {
        name: `${family(module)} revoke`,
        effect: "destructive",
        summary: `Révoque une clé d'API ${OF[module]} : l'API la refuse dès l'appel suivant${module === "mail" ? ", ses webhooks passent en pause" : ""}. Équipe HGDC seulement (DELETE /api/v1/${module}/keys/{id}).`,
        args: [{ name: "id", description: `identifiant de la clé (\`basalte ${family(module)} list\`)` }],
        options: { yes: YES },
        examples: [`basalte ${family(module)} revoke <id> --org kfisa`, `basalte ${family(module)} revoke <id> --org kfisa --yes --json`],
      },
      `/api/v1/${module}`,
    )
    this.module = module
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Révoquer la clé ${id} ? Ce qui s'en sert sera refusé.`, this.name)
    const done = /** @type {{ id: string, revoked: true }} */ (await http(`/keys/${encodeURIComponent(id)}`, { method: "DELETE" }))
    ctx.output.done(done, `Clé ${id} révoquée.`)
    return EXIT.ok
  }
}

/** `keys create` de Déploiements, à côté de `keys list` et `keys revoke`. */
export const hostKeysCreate = hostCreate

/** `<module> keys create` et `<module> keys revoke`, à côté de `<module> keys list`. @param {Exclude<Module, "host">} module */
export const moduleKeyWrites = (module) => [module === "mail" ? mailCreate() : accessCreate(module), new KeysRevokeStaffCommand(module)]
