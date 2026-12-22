// Contacts, réservés à l'équipe HGDC : `/api/v1/org/contacts` (routes `staff` de `convex/contacts/api.ts` du module `id`,
// ADR 0030 et 0039 de basalte). Seul le jeton personnel d'un compte de l'équipe y passe. La liste arrive entière :
// les filtres se jouent ici.

import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { zurichDay } from "../format.js"
import { allOf, bodyFromFile, clearable, defined, FROM_FILE } from "../options.js"
import { confirm, YES } from "../stdin.js"
import { StaffWriteCommand } from "./billing-writes.js"
import { choiceOf, pathOf } from "./tickets.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/** @typedef {import("../command.js").OptionSpec} OptionSpec */
/**
 * @typedef {{ id: string, name: string, company: string | null, email: string | null, phone: string | null,
 *   status: string, form: string, boards: { slug: string, name: string }[], tags: string[], lastContactOn: string | null,
 *   nextStep: string | null, followUpOn: string | null, note: string | null }} Contact
 */

const STATUS = /** @type {Record<string, string>} */ ({ client: "client", prospect: "prospect", ancien: "ancien client" })
const FORM = /** @type {Record<string, string>} */ ({ tu: "tu", vous: "vous" })
const ID_ARG = [{ name: "id", description: "identifiant du contact (`basalte contacts list`)" }]

class ContactsCommand extends StaffWriteCommand {
  /** @param {ConstructorParameters<typeof StaffWriteCommand>[0]} spec */
  constructor(spec) {
    super(spec, "/api/v1/org/contacts")
  }
}

const OPTIONS = /** @type {Record<string, OptionSpec>} */ ({
  name: { type: "string", description: "nom de la personne" },
  company: { type: "string", description: "entreprise" },
  email: { type: "string", description: "adresse e-mail" },
  phone: { type: "string", description: "téléphone" },
  status: { type: "string", description: "client, prospect ou ancien (défaut : client)" },
  form: { type: "string", description: "tu ou vous (défaut : vous)" },
  project: { type: "string", multiple: true, description: "slug d'un projet suivi ; répétable, remplace tous les projets" },
  tag: { type: "string", multiple: true, description: "étiquette ; répétable, remplace toutes les étiquettes" },
  "last-contact": { type: "string", description: "dernier échange, AAAA-MM-JJ" },
  next: { type: "string", description: "prochaine étape" },
  "follow-up": { type: "string", description: "jour de la relance, AAAA-MM-JJ" },
  note: { type: "string", description: "note" },
  "from-file": FROM_FILE,
})

/** Une liste répétable ; une seule valeur vide (`--tag ""`) la vide. @param {Values} values @param {string} name */
function listOf(values, name) {
  const all = allOf(values, name)
  return all?.length === 1 && all[0] === "" ? [] : all
}

/** Le corps d'un contact : `--from-file`, complété par les options. @param {Context} ctx @param {Values} values */
const contactBody = (ctx, values) => ({
  ...bodyFromFile(ctx.cwd, values),
  ...defined({
    name: stringOf(values.name),
    company: clearable(values, "company"),
    email: clearable(values, "email"),
    phone: clearable(values, "phone"),
    status: choiceOf(values, "status", STATUS),
    form: choiceOf(values, "form", FORM),
    boards: listOf(values, "project"),
    tags: listOf(values, "tag"),
    lastContactOn: clearable(values, "last-contact"),
    nextStep: clearable(values, "next"),
    followUpOn: clearable(values, "follow-up"),
    note: clearable(values, "note"),
  }),
})

/** Même mot, à la casse et aux accents près, comme dans la console. @param {string} text */
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae")

class ContactsListCommand extends ContactsCommand {
  constructor() {
    super({
      name: "contacts list",
      effect: "read",
      summary: "Liste les contacts : identifiant, nom, entreprise, e-mail, statut, projets, relance. Équipe HGDC seulement (GET /api/v1/org/contacts).",
      options: {
        status: { type: "string", description: "n'en garde qu'un statut : client, prospect ou ancien" },
        tag: { type: "string", description: "n'en garde que les contacts qui portent cette étiquette" },
        project: { type: "string", description: "n'en garde que les contacts de ce projet suivi (slug)" },
        due: { type: "boolean", description: "n'en garde que les relances dues" },
      },
      examples: ["basalte contacts list --org hgdc", "basalte contacts list --tag \"Vœux 2026\" --json", "basalte contacts list --due"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const status = choiceOf(values, "status", STATUS)
    const tag = stringOf(values.tag)
    const project = stringOf(values.project)
    const answer = /** @type {{ contacts: Contact[] }} */ (await this.http(ctx, values)(""))
    const today = zurichDay(Date.now()) ?? ""
    const contacts = answer.contacts.filter(
      (c) =>
        (status === undefined || c.status === status) &&
        (tag === undefined || c.tags.some((own) => plain(own) === plain(tag))) &&
        (project === undefined || c.boards.some((board) => board.slug === project)) &&
        (!values.due || (c.followUpOn !== null && c.followUpOn <= today)),
    )
    if (ctx.output.json) {
      ctx.output.result({ contacts })
      return 0
    }
    const rows = contacts.map((c) => [
      c.id,
      c.name,
      c.company ?? "",
      c.email ?? "",
      STATUS[c.status] ?? c.status,
      c.boards.map((board) => board.slug).join(", "),
      c.followUpOn ? `relance ${c.followUpOn}` : "",
    ])
    ctx.output.list({ data: rows }, rows, "")
    return 0
  }
}

class ContactsCreateCommand extends ContactsCommand {
  constructor() {
    super({
      name: "contacts create",
      summary: "Ajoute un contact et écrit son identifiant. Équipe HGDC seulement (POST /api/v1/org/contacts).",
      options: OPTIONS,
      examples: ["basalte contacts create --name \"Anne Exemple\" --company \"Exemple SA\" --email anne@exemple.ch --project site-exemple --tag \"Vœux 2026\""],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const body = /** @type {Record<string, unknown>} */ (contactBody(ctx, values))
    if (body.name === undefined) throw usageError("Option manquante : --name.", `Lance \`basalte ${this.name} --help\`.`)
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)("", { method: "POST", json: body }))
    ctx.output.result(created, created.id)
    return 0
  }
}

class ContactsUpdateCommand extends ContactsCommand {
  constructor() {
    super({
      name: "contacts update",
      summary: "Change un contact ; une option absente garde sa valeur, un texte vide (\"\") vide le champ. Équipe HGDC seulement (PATCH /api/v1/org/contacts/{id}).",
      args: ID_ARG,
      options: OPTIONS,
      examples: ["basalte contacts update <id> --next \"Envoyer le devis\" --follow-up 2027-01-10", "basalte contacts update <id> --follow-up \"\""],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const body = this.changes(contactBody(ctx, values))
    await this.http(ctx, values)(pathOf("", id), { method: "PATCH", json: body })
    ctx.output.done({ id, updated: true }, `Contact ${id} modifié.`)
    return 0
  }
}

class ContactsDeleteCommand extends ContactsCommand {
  constructor() {
    super({
      name: "contacts delete",
      effect: "destructive",
      summary: "Supprime un contact. Équipe HGDC seulement (DELETE /api/v1/org/contacts/{id}).",
      args: ID_ARG,
      options: { yes: YES },
      examples: ["basalte contacts delete <id> --yes"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Supprimer le contact ${id} ? C'est sans retour.`, this.name)
    await http(pathOf("", id), { method: "DELETE" })
    ctx.output.done({ id, deleted: true }, `Contact ${id} supprimé.`)
    return 0
  }
}

/** Les contacts, dans l'ordre de l'aide. */
export const contacts = () => [
  new ContactsListCommand(),
  new ContactsCreateCommand(),
  new ContactsUpdateCommand(),
  new ContactsDeleteCommand(),
]
