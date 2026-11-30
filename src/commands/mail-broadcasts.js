// Modèles (lecture seule) et campagnes d'E-mails : `/api/v1/mail/templates` et `/api/v1/mail/broadcasts` (contrat :
// `key.openapi.json` du module). Lancer une campagne écrit à de vraies personnes : confirmation, ou `--yes`.

import { ApiCommand, idArg, paging } from "../api-command.js"
import { stringOf } from "../command.js"
import { confirm, YES } from "../stdin.js"
import { defined, HTML_FILE, htmlOf } from "../options.js"

/**
 * @typedef {{ id: string, name: string, subject: string, preview_text: string | null, from: string | null,
 *   reply_to: string | null, variables: { key: string, fallback_value: string | null }[], created_at: string,
 *   updated_at: string, html?: string | null, text?: string | null }} Template
 * @typedef {{ id: string, name: string | null, from: string, subject: string, preview_text: string | null,
 *   reply_to: string | null, list_id: string | null, status: string, recipients: number | null, unsubscribes: number,
 *   created_at: string, scheduled_at: string | null, error: string | null, sent_at: string | null }} Broadcast
 */

export class TemplatesListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail templates list",
      effect: "read",
      summary: "Liste les modèles d'e-mails (GET /api/v1/mail/templates). Ils se rédigent dans la console.",
      options: paging("after"),
      examples: ["basalte mail templates list", "basalte mail templates list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), after: stringOf(values.after) }
    const page = /** @type {{ data: Template[], has_more: boolean, next_cursor: string | null }} */ (
      await this.http(ctx, values)("/templates", { query })
    )
    ctx.output.list(page, page.data.map((t) => [t.id, t.updated_at, t.name, t.subject]), "--after")
    return 0
  }
}

export class TemplatesGetCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail templates get",
      effect: "read",
      summary: "Montre un modèle : objet, expéditeur, variables et texte (GET /api/v1/mail/templates/{id}).",
      args: idArg("identifiant du modèle (`basalte mail templates list`)"),
      examples: ["basalte mail templates get <id>", "basalte mail templates get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const t = /** @type {Template} */ (await this.http(ctx, values)(`/templates/${encodeURIComponent(id)}`))
    const variables = t.variables.map((v) => `${v.key}${v.fallback_value === null ? "" : ` (défaut : ${v.fallback_value})`}`)
    ctx.output.fields(
      t,
      [
        ["Identifiant", t.id],
        ["Nom", t.name],
        ["Objet", t.subject],
        ["De", t.from],
        ["Répondre à", t.reply_to],
        ["Variables", variables],
        ["Modifié le", t.updated_at],
      ],
      t.text ? [t.text] : [],
    )
    return 0
  }
}

export class BroadcastsListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail broadcasts list",
      effect: "read",
      summary: "Liste les campagnes : état, destinataires, objet (GET /api/v1/mail/broadcasts).",
      options: paging("after"),
      examples: ["basalte mail broadcasts list", "basalte mail broadcasts list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), after: stringOf(values.after) }
    const page = /** @type {{ data: Broadcast[], has_more: boolean, next_cursor: string | null }} */ (
      await this.http(ctx, values)("/broadcasts", { query })
    )
    const rows = page.data.map((b) => [b.id, b.status, b.recipients === null ? "" : `${b.recipients} destinataires`, b.subject])
    ctx.output.list(page, rows, "--after")
    return 0
  }
}

const BROADCAST_ID = idArg("identifiant de la campagne (`basalte mail broadcasts list`)")

/** @param {(path: string) => Promise<any>} http @param {string} id @returns {Promise<Broadcast>} */
const readBroadcast = (http, id) => http(`/broadcasts/${encodeURIComponent(id)}`)

export class BroadcastsGetCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail broadcasts get",
      effect: "read",
      summary: "Montre une campagne : état, liste, objet, dates (GET /api/v1/mail/broadcasts/{id}).",
      args: BROADCAST_ID,
      examples: ["basalte mail broadcasts get <id>", "basalte mail broadcasts get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const b = await readBroadcast(this.http(ctx, values), this.need(values, "id"))
    ctx.output.fields(b, [
      ["Identifiant", b.id],
      ["Nom", b.name],
      ["État", b.status],
      ["Liste", b.list_id],
      ["De", b.from],
      ["Objet", b.subject],
      ["Destinataires", b.recipients],
      ["Désabonnements", b.unsubscribes],
      ["Prévue le", b.scheduled_at],
      ["Envoyée le", b.sent_at],
      ["Erreur", b.error],
    ])
    return 0
  }
}

export class BroadcastsCreateCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail broadcasts create",
      effect: "write",
      summary: "Crée une campagne en brouillon, sans rien envoyer (POST /api/v1/mail/broadcasts), et écrit son identifiant.",
      options: {
        name: { type: "string", description: "nom interne de la campagne" },
        from: { type: "string", description: "expéditeur, d'un domaine vérifié" },
        subject: { type: "string", description: "objet" },
        "preview-text": { type: "string", description: "texte d'aperçu, montré après l'objet" },
        "reply-to": { type: "string", description: "adresse de réponse" },
        html: { type: "string", description: "corps en HTML" },
        "html-file": HTML_FILE,
        text: { type: "string", description: "corps en texte brut" },
        "template-id": { type: "string", description: "modèle à reprendre (`basalte mail templates list`)" },
        "list-id": { type: "string", description: "liste des destinataires (`basalte mail lists list`)" },
      },
      examples: [
        'basalte mail broadcasts create --from bonjour@exemple.ch --subject "Nouveautés" --list-id <liste> --html-file lettre.html',
        "basalte mail broadcasts create --template-id <modèle> --list-id <liste> --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = defined({
      name: stringOf(values.name),
      from: stringOf(values.from),
      subject: stringOf(values.subject),
      preview_text: stringOf(values["preview-text"]),
      reply_to: stringOf(values["reply-to"]),
      html: htmlOf(ctx.cwd, values),
      text: stringOf(values.text),
      template_id: stringOf(values["template-id"]),
      list_id: stringOf(values["list-id"]),
    })
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)("/broadcasts", { method: "POST", json: body, retry: "refused" }))
    ctx.output.result(created, created.id)
    return 0
  }
}

export class BroadcastsSendCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail broadcasts send",
      effect: "destructive",
      summary: "Lance une campagne, tout de suite ou à --at : elle part vers chaque contact de sa liste (POST /api/v1/mail/broadcasts/{id}/send).",
      args: BROADCAST_ID,
      options: { at: { type: "string", description: "date d'envoi, ISO 8601 (2026-12-01T09:00:00+01:00) ; sans elle, tout de suite" }, yes: YES },
      examples: ["basalte mail broadcasts send <id>", "basalte mail broadcasts send <id> --at 2026-12-01T09:00:00+01:00 --yes"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const at = stringOf(values.at)
    const http = this.http(ctx, values)
    // La question montre ce qui part et vers qui : objet et liste relus avant, jamais devinés.
    const b = await readBroadcast(http, id)
    const list = b.list_id ? await listName(http, b.list_id) : "aucune liste"
    await confirm(ctx, values, `Envoyer « ${b.subject} » à ${list} ${at ? `le ${at}` : "maintenant"} ?`, this.name)
    // Une campagne ne part qu'une fois ; rejouée après une panne, la demande serait refusée : seul un 429 se rejoue.
    const done = /** @type {{ id: string }} */ (
      await http(`/broadcasts/${encodeURIComponent(id)}/send`, { method: "POST", json: defined({ scheduled_at: at }), retry: "refused" })
    )
    ctx.output.done(done, at ? `${done.id} prévue le ${at}.` : `${done.id} en cours d'envoi.`)
    return 0
  }
}

/**
 * « la liste Clients (120 contacts) », lue dans les listes ; l'identifiant seul si elle n'est pas dans la première page.
 * @param {(path: string, request?: import("../api.js").RequestOptions) => Promise<any>} http
 * @param {string} id
 */
async function listName(http, id) {
  const { data } = /** @type {{ data: { id: string, name: string, contacts_count: number }[] }} */ (await http("/lists", { query: { limit: "100" } }))
  const list = data.find((candidate) => candidate.id === id)
  return list ? `la liste ${list.name} (${list.contacts_count} contacts)` : `la liste ${id}`
}

export class BroadcastsCancelCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail broadcasts cancel",
      effect: "write",
      summary: "Annule une campagne programmée, avant son départ (POST /api/v1/mail/broadcasts/{id}/cancel).",
      args: BROADCAST_ID,
      examples: ["basalte mail broadcasts cancel <id>", "basalte mail broadcasts cancel <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const done = /** @type {{ id: string }} */ (
      await this.http(ctx, values)(`/broadcasts/${encodeURIComponent(id)}/cancel`, { method: "POST", retry: "refused" })
    )
    ctx.output.done(done, `${done.id} annulée.`)
    return 0
  }
}
