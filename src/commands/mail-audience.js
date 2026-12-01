// Contacts et listes d'E-mails : `/api/v1/mail/contacts` et `/api/v1/mail/lists` (contrat : `key.openapi.json` du module).
// L'import est dans `mail-import.js`.

import { ApiCommand, DeleteCommand, FULL_KEY, idArg, paging, withKeyRemedy } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { allOf, defined, pairsOf, switchOf } from "../options.js"
import { zurich } from "../format.js"

/**
 * @typedef {{ id: string, email: string, first_name: string | null, last_name: string | null, unsubscribed: boolean,
 *   status: string, properties: Record<string, string>, created_at: string }} Contact
 * @typedef {{ id: string, name: string, contacts_count: number, created_at: string }} List
 */

const CONTACT_ID = idArg("identifiant ou adresse e-mail du contact (`basalte mail contacts list`)")

export class ContactsListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail contacts list",
      effect: "read",
      summary: "Liste les contacts : état, adresse, nom (GET /api/v1/mail/contacts).",
      options: paging("after"),
      examples: ["basalte mail contacts list --limit 50", "basalte mail contacts list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), after: stringOf(values.after) }
    const page = /** @type {{ data: Contact[], has_more: boolean, next_cursor: string | null }} */ (
      await this.http(ctx, values)("/contacts", { query })
    )
    const rows = page.data.map((c) => [c.id, c.status, c.email, [c.first_name, c.last_name].filter(Boolean).join(" ")])
    ctx.output.list(page, rows, "--after")
    return 0
  }
}

export class ContactsGetCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail contacts get",
      effect: "read",
      summary: "Montre un contact et ses propriétés (GET /api/v1/mail/contacts/{id}).",
      args: CONTACT_ID,
      examples: ["basalte mail contacts get <id>", "basalte mail contacts get client@exemple.ch --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const c = /** @type {Contact} */ (await this.http(ctx, values)(`/contacts/${encodeURIComponent(id)}`))
    const properties = Object.entries(c.properties).map(([key, value]) => `${key} = ${value}`)
    ctx.output.fields(
      c,
      [
        ["Identifiant", c.id],
        ["Adresse", c.email],
        ["Prénom", c.first_name],
        ["Nom", c.last_name],
        ["État", c.status],
        ["Créé le", zurich(c.created_at)],
      ],
      properties,
    )
    return 0
  }
}

/** Options communes à l'ajout et à la mise à jour d'un contact. */
const CONTACT_FIELDS = /** @type {import("../api-command.js").Options} */ ({
  "first-name": { type: "string", description: "prénom" },
  "last-name": { type: "string", description: "nom" },
  unsubscribed: { type: "boolean", description: "désabonné : ne reçoit plus les campagnes" },
  property: { type: "string", multiple: true, description: "propriété libre, clé=valeur ; répétable" },
  list: { type: "string", multiple: true, description: "identifiant d'une liste où ajouter le contact (`basalte mail lists list`) ; répétable" },
})

/**
 * Le corps commun à POST et PATCH, avec les noms de champs de l'API.
 * @param {import("../command.js").Values} values
 * @param {boolean | undefined} unsubscribed
 */
const contactBody = (values, unsubscribed) => {
  const properties = pairsOf(values, "property")
  return defined({
    first_name: stringOf(values["first-name"]),
    last_name: stringOf(values["last-name"]),
    unsubscribed,
    properties: properties && Object.fromEntries(properties),
    list_ids: allOf(values, "list"),
  })
}

export class ContactsAddCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail contacts add",
      effect: "write",
      summary: "Ajoute un contact (POST /api/v1/mail/contacts) et écrit son identifiant.",
      options: { email: { type: "string", description: "adresse e-mail (obligatoire)" }, ...CONTACT_FIELDS },
      examples: [
        "basalte mail contacts add --email client@exemple.ch --first-name Anne --list <liste>",
        "basalte mail contacts add --email client@exemple.ch --property entreprise=Exemple --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = { email: this.need(values, "email"), ...contactBody(values, values.unsubscribed ? true : undefined) }
    // Rejoué après une panne, l'ajout pourrait créer le contact deux fois : seul un 429 se rejoue.
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)("/contacts", { method: "POST", json: body, retry: "refused" }))
    ctx.output.result(created, created.id)
    return 0
  }
}

export class ContactsUpdateCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail contacts update",
      effect: "write",
      summary: "Change un contact ; un champ absent ne change pas, --list ajoute à une liste (PATCH /api/v1/mail/contacts/{id}).",
      args: CONTACT_ID,
      options: { ...CONTACT_FIELDS, subscribed: { type: "boolean", description: "réabonne un contact désabonné" } },
      examples: ["basalte mail contacts update <id> --last-name Martin", "basalte mail contacts update client@exemple.ch --unsubscribed"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const body = contactBody(values, switchOf(values, "unsubscribed", "subscribed"))
    if (!Object.keys(body).length) throw usageError("Rien à changer : donne au moins une option.", `Lance \`basalte ${this.name} --help\`.`)
    const done = /** @type {{ id: string }} */ (
      await this.http(ctx, values)(`/contacts/${encodeURIComponent(id)}`, { method: "PATCH", json: body })
    )
    ctx.output.done(done, `${done.id} mis à jour.`)
    return 0
  }
}

export const contactsRemove = () =>
  new DeleteCommand("mail", { name: "mail contacts remove", path: "/contacts", what: "le contact", list: "mail contacts list" })

export class ContactsFieldsCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail contacts fields",
      effect: "read",
      summary: "Liste les propriétés libres des contacts, utilisables en variables d'un e-mail (GET /api/v1/mail/contacts/fields).",
      examples: ["basalte mail contacts fields", "basalte mail contacts fields --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: { key: string }[] }} */ (await withKeyRemedy(this.http(ctx, values)("/contacts/fields"), FULL_KEY.mail))
    ctx.output.list(page, page.data.map((field) => [field.key]), "")
    return 0
  }
}

export const listsRemove = () =>
  new DeleteCommand("mail", { name: "mail lists remove", path: "/lists", what: "la liste", list: "mail lists list", remedy: FULL_KEY.mail })

export class ListsListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail lists list",
      effect: "read",
      summary: "Liste les listes de contacts et leur taille (GET /api/v1/mail/lists).",
      options: paging("after"),
      examples: ["basalte mail lists list", "basalte mail lists list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), after: stringOf(values.after) }
    const page = /** @type {{ data: List[], has_more: boolean, next_cursor: string | null }} */ (
      await this.http(ctx, values)("/lists", { query })
    )
    ctx.output.list(page, page.data.map((list) => [list.id, `${list.contacts_count} contacts`, list.name]), "--after")
    return 0
  }
}

export class ListsAddCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail lists add",
      effect: "write",
      summary: "Crée une liste de contacts (POST /api/v1/mail/lists) et écrit son identifiant.",
      options: { name: { type: "string", description: "nom de la liste, 60 caractères au plus" } },
      examples: ['basalte mail lists add --name "Lettre mensuelle"', 'basalte mail lists add --name Clients --json'],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const json = { name: this.need(values, "name") }
    const created = /** @type {{ id: string, name: string }} */ (await this.http(ctx, values)("/lists", { method: "POST", json, retry: "refused" }))
    ctx.output.result(created, created.id)
    return 0
  }
}
