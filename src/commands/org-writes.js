// Écritures de l'organisation, réservées à l'équipe HGDC : `/api/v1/org/…` (routes `staff` de `convex/org/api.ts` du
// module `id` ; fonctions : `convex/org/memberKeyWrites.ts`, `keyWrites.ts`, `allowlistKeyWrites.ts`, ADR 0030 de
// basalte). Seul le jeton personnel d'un compte de l'équipe y passe (`basalte login`, sans --module), jamais une clé de
// module ; la personne doit être admin de l'organisation visée (--org), propriétaire pour ce qui touche une personne
// propriétaire et pour transférer : les règles de rôle de la console. Une personne se désigne par son adresse e-mail.
// `org create` part de l'organisation de --org (celle de la porte) et fait de toi la propriétaire de la nouvelle. Restent
// à la console : quitter une organisation, répondre à une invitation (gestes d'une personne pour elle-même), déposer une
// icône.

import { idArg } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { allOf, defined } from "../options.js"
import { confirm, YES } from "../stdin.js"
import { StaffWriteCommand } from "./billing-writes.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/** @typedef {import("../command.js").OptionSpec} OptionSpec */

const ORG = "/api/v1/org"
const ROLES = ["member", "admin", "owner"]
const KINDS = ["hosted", "external"]
const MODULES = ["host", "mail", "status", "analytics", "docs"]

const EMAIL = [{ name: "email", description: "adresse e-mail de la personne (`basalte org members`)" }]

/** Une écriture de l'organisation par l'équipe HGDC. */
class OrgWriteCommand extends StaffWriteCommand {
  /** @param {ConstructorParameters<typeof StaffWriteCommand>[0]} spec */
  constructor(spec) {
    super(spec, ORG)
  }
}

/** Une valeur parmi `allowed`, ou une erreur d'usage. @param {string} value @param {string[]} allowed @param {string} flag */
function oneOf(value, allowed, flag) {
  if (!allowed.includes(value)) throw usageError(`${flag} attend ${allowed.join(", ")} (reçu : ${value}).`)
  return value
}

class OrgCreateCommand extends OrgWriteCommand {
  constructor() {
    super({
      name: "org create",
      summary: "Crée une organisation dont tu deviens propriétaire ; son adresse est tirée du nom. --org dit d'où part l'appel (une organisation dont tu es admin). Équipe HGDC seulement (POST /api/v1/org/organizations).",
      args: [{ name: "name", description: "nom de la nouvelle organisation" }],
      options: { ide: { type: "string", description: "numéro IDE CHE-123.456.789 (facultatif)" } },
      examples: ["basalte org create \"JL Immobilier\" --org hgdc", "basalte org create \"KFI SA\" --ide CHE-123.456.789"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const body = { name: this.need(values, "name"), ...defined({ ide: stringOf(values.ide) }) }
    const created = /** @type {{ id: string, slug: string, name: string }} */ (
      await this.http(ctx, values)("/organizations", { method: "POST", json: body })
    )
    ctx.output.result(created, `Organisation créée : ${created.name} (${created.slug}). Lance \`basalte switch ${created.slug}\` pour y travailler.`)
    return 0
  }
}

class OrgUpdateCommand extends OrgWriteCommand {
  constructor() {
    super({
      name: "org update",
      summary: "Renomme l'organisation ou change son numéro IDE ; l'IDE d'une organisation vérifiée reste à HGDC. Équipe HGDC seulement (PATCH /api/v1/org).",
      options: {
        name: { type: "string", description: "nouveau nom (défaut : le nom actuel)" },
        ide: { type: "string", description: "numéro IDE CHE-123.456.789 ; une valeur vide le retire" },
      },
      examples: ["basalte org update --org kfisa --name \"KFI SA\"", "basalte org update --org kfisa --ide CHE-123.456.789"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const name = stringOf(values.name)
    const ide = stringOf(values.ide)
    if (name === undefined && ide === undefined) throw usageError("Donne --name, --ide ou les deux.")
    const http = this.http(ctx, values)
    // Le serveur écrit le nom à chaque fois : sans --name, celui d'aujourd'hui.
    const current = name ?? /** @type {{ name: string }} */ (await http("")).name
    await http("", { method: "PATCH", json: { name: current, ...defined({ ide }) } })
    ctx.output.done({ updated: true }, "Organisation modifiée.")
    return 0
  }
}

/**
 * Un geste sur une personne, désignée par son adresse : `POST <path>` avec `{ email, …extra }`, confirmé s'il ne se
 * rattrape pas.
 */
class MemberGestureCommand extends OrgWriteCommand {
  /**
   * @param {{ name: string, summary: string, path: string, done: string, question?: string,
   *   options?: Record<string, OptionSpec>, extra?: (values: Values) => Record<string, unknown>, examples: string[] }} spec
   */
  constructor(spec) {
    super({
      name: spec.name,
      effect: spec.question ? "destructive" : "write",
      summary: spec.summary,
      args: EMAIL,
      options: { ...spec.options, ...(spec.question ? { yes: YES } : {}) },
      examples: spec.examples,
    })
    this.spec = spec
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const email = this.need(values, "email")
    const { spec } = this
    const body = { email, ...spec.extra?.(values) }
    const http = this.http(ctx, values)
    if (spec.question) await confirm(ctx, values, spec.question.replace("{email}", email), this.name)
    await http(spec.path, { method: "POST", json: body })
    ctx.output.done({ email, done: true }, spec.done.replace("{email}", email))
    return 0
  }
}

const roleOf = (/** @type {Values} */ values, /** @type {string[]} */ allowed, fallback = "") =>
  oneOf(stringOf(values.role) ?? fallback, allowed, "--role")

const MembersInviteCommand = () =>
  new MemberGestureCommand({
    name: "org members invite",
    summary: "Invite une personne par e-mail, comme membre ou admin (propriétaire : nomme un membre ensuite). Équipe HGDC seulement (POST /api/v1/org/invitations).",
    path: "/invitations",
    options: { role: { type: "string", description: "member (défaut) ou admin" } },
    extra: (values) => ({ role: roleOf(values, ["member", "admin"], "member") }),
    done: "Invitation envoyée à {email}.",
    examples: ["basalte org members invite ada@exemple.ch --org kfisa", "basalte org members invite ada@exemple.ch --role admin"],
  })
const MembersCancelInviteCommand = () =>
  new MemberGestureCommand({
    name: "org members cancel-invite",
    summary: "Annule l'invitation en attente de cette adresse. Équipe HGDC seulement (POST /api/v1/org/invitations/cancel).",
    path: "/invitations/cancel",
    done: "Invitation de {email} annulée.",
    examples: ["basalte org members cancel-invite ada@exemple.ch --org kfisa"],
  })
const MembersRoleCommand = () =>
  new MemberGestureCommand({
    name: "org members role",
    summary: "Change le rôle d'un membre : member, admin ou owner (propriétaire pour toucher une personne propriétaire). Équipe HGDC seulement (POST /api/v1/org/members/role).",
    path: "/members/role",
    options: { role: { type: "string", description: "member, admin ou owner (obligatoire)" } },
    extra: (values) => ({ role: roleOf(values, ROLES) }),
    done: "Rôle de {email} changé.",
    examples: ["basalte org members role ada@exemple.ch --role admin --org kfisa"],
  })
const MembersRemoveCommand = () =>
  new MemberGestureCommand({
    name: "org members remove",
    summary: "Retire un membre de l'organisation ; ses clés d'API cessent de servir. Équipe HGDC seulement (POST /api/v1/org/members/remove).",
    path: "/members/remove",
    question: "Retirer {email} de l'organisation ? Il faudra l'inviter à nouveau.",
    done: "{email} retiré de l'organisation.",
    examples: ["basalte org members remove ada@exemple.ch --org kfisa --yes"],
  })
const MembersTransferCommand = () =>
  new MemberGestureCommand({
    name: "org members transfer",
    summary: "Transfère la propriété à un membre : il devient propriétaire, toi admin. Propriétaire seulement. Équipe HGDC seulement (POST /api/v1/org/members/transfer).",
    path: "/members/transfer",
    question: "Transférer la propriété de l'organisation à {email} ? Tu deviens admin.",
    done: "{email} est propriétaire ; tu es admin.",
    examples: ["basalte org members transfer ada@exemple.ch --org kfisa --yes"],
  })

const projectPath = (/** @type {string} */ id) => `/projects/${encodeURIComponent(id)}`

class ProjectsCreateCommand extends OrgWriteCommand {
  constructor() {
    super({
      name: "org projects create",
      summary: "Crée un projet de l'organisation, hébergé ou externe ; rend son identifiant. Équipe HGDC seulement (POST /api/v1/org/projects).",
      options: {
        name: { type: "string", description: "nom du projet (obligatoire)" },
        kind: { type: "string", description: "hosted (hébergé par Déploiements) ou external (obligatoire)" },
      },
      examples: ["basalte org projects create --name \"Site vitrine\" --kind hosted --org kfisa"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const body = { name: this.need(values, "name"), kind: oneOf(this.need(values, "kind"), KINDS, "--kind") }
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)("/projects", { method: "POST", json: body }))
    ctx.output.result(created, created.id)
    return 0
  }
}

class ProjectsUpdateCommand extends OrgWriteCommand {
  constructor() {
    super({
      name: "org projects update",
      summary: "Renomme un projet ou remplace ses modules ; une option absente garde sa valeur. Équipe HGDC seulement (PATCH /api/v1/org/projects/{id}).",
      args: idArg("identifiant du projet (`basalte org projects`)"),
      options: {
        name: { type: "string", description: "nouveau nom" },
        module: { type: "string", multiple: true, description: `module activé (${MODULES.join(", ")}) ; répétable, remplace la liste` },
      },
      examples: ["basalte org projects update <id> --name Site", "basalte org projects update <id> --module host --module status"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const modules = allOf(values, "module")?.map((module) => oneOf(module, MODULES, "--module"))
    const body = defined({ name: stringOf(values.name), modules })
    if (Object.keys(body).length === 0) throw usageError("Donne --name, --module ou les deux.")
    await this.http(ctx, values)(projectPath(id), { method: "PATCH", json: body })
    ctx.output.done({ id, updated: true }, `Projet ${id} modifié.`)
    return 0
  }
}

class ProjectsDeleteCommand extends OrgWriteCommand {
  constructor() {
    super({
      name: "org projects delete",
      effect: "destructive",
      summary: "Retire un projet de l'organisation ; les données de chaque module restent, seul le lien disparaît. Équipe HGDC seulement (DELETE /api/v1/org/projects/{id}).",
      args: idArg("identifiant du projet (`basalte org projects`)"),
      options: { yes: YES },
      examples: ["basalte org projects delete <id> --yes"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Retirer le projet ${id} de l'organisation ?`, this.name)
    await http(projectPath(id), { method: "DELETE" })
    ctx.output.done({ id, deleted: true }, `Projet ${id} retiré.`)
    return 0
  }
}

class BrandingSetCommand extends OrgWriteCommand {
  constructor() {
    super({
      name: "org branding set",
      summary: "Écrit la personnalisation reprise par chaque module : nom affiché et couleur ; une valeur vide retire le réglage. Équipe HGDC seulement (PUT /api/v1/org/branding).",
      options: {
        "display-name": { type: "string", description: "nom affiché (obligatoire ; \"\" le retire)" },
        color: { type: "string", description: "couleur #rrggbb (obligatoire ; \"\" la retire)" },
      },
      examples: ["basalte org branding set --display-name \"KFI\" --color \"#0055aa\" --org kfisa"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    // Le serveur remplace les deux : chacun est demandé, pour ne rien effacer par oubli.
    const displayName = stringOf(values["display-name"])
    const color = stringOf(values.color)
    if (displayName === undefined || color === undefined)
      throw usageError("Donne --display-name et --color ; une valeur vide (\"\") retire le réglage.")
    await this.http(ctx, values)("/branding", { method: "PUT", json: { displayName, color } })
    ctx.output.done({ saved: true }, "Personnalisation enregistrée.")
    return 0
  }
}

class BrandingRemoveLogoCommand extends OrgWriteCommand {
  constructor() {
    super({
      name: "org branding remove-logo",
      effect: "destructive",
      summary: "Retire l'icône de l'organisation et efface son fichier. Équipe HGDC seulement (DELETE /api/v1/org/branding/logo).",
      options: { yes: YES },
      examples: ["basalte org branding remove-logo --org kfisa --yes"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const http = this.http(ctx, values)
    await confirm(ctx, values, "Retirer l'icône de l'organisation ? Son fichier est effacé.", this.name)
    await http("/branding/logo", { method: "DELETE" })
    ctx.output.done({ removed: true }, "Icône retirée.")
    return 0
  }
}

/** Ouvrir ou fermer l'inscription à une adresse : la liste est commune à toute l'instance. */
class AllowlistCommand extends OrgWriteCommand {
  /** @param {"add" | "remove"} verb */
  constructor(verb) {
    super({
      name: `org allowlist ${verb}`,
      summary:
        verb === "add"
          ? "Ouvre l'inscription à une adresse (liste d'accès de Basalte, commune à toutes les organisations). Équipe HGDC seulement (POST /api/v1/org/allowlist)."
          : "Ferme l'inscription à une adresse ; un compte déjà créé reste. Équipe HGDC seulement (POST /api/v1/org/allowlist/remove).",
      args: [{ name: "email", description: "adresse e-mail" }],
      examples: [`basalte org allowlist ${verb} ada@exemple.ch`],
    })
    this.verb = verb
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const email = this.need(values, "email")
    const path = this.verb === "add" ? "/allowlist" : "/allowlist/remove"
    const answer = /** @type {{ result: string }} */ (await this.http(ctx, values)(path, { method: "POST", json: { email } }))
    const text = { added: `${email} peut s'inscrire.`, unchanged: `${email} pouvait déjà s'inscrire.`, removed: `${email} ne peut plus s'inscrire.`, absent: `${email} n'était pas sur la liste.` }
    ctx.output.done({ email, result: answer.result }, text[/** @type {keyof typeof text} */ (answer.result)] ?? answer.result)
    return 0
  }
}

/** Les écritures de l'organisation, dans l'ordre de l'aide : organisation, membres, projets, personnalisation, liste. */
export const orgWrites = () => [
  new OrgCreateCommand(),
  new OrgUpdateCommand(),
  MembersInviteCommand(),
  MembersCancelInviteCommand(),
  MembersRoleCommand(),
  MembersRemoveCommand(),
  MembersTransferCommand(),
  new ProjectsCreateCommand(),
  new ProjectsUpdateCommand(),
  new ProjectsDeleteCommand(),
  new BrandingSetCommand(),
  new BrandingRemoveLogoCommand(),
  new AllowlistCommand("add"),
  new AllowlistCommand("remove"),
]
