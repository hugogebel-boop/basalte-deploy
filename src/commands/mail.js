// Famille `mail` : l'API unique d'E-mails, `/api/v1/mail/emails` (contrat : `key.openapi.json` du module).

import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { ApiCommand } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"

/** @typedef {{ id: string, from: string, to: string[], subject: string, created_at: string, last_event: string }} Email */

/** @param {string} path */
function readHtml(path) {
  try {
    return readFileSync(path, "utf8")
  } catch {
    throw usageError(`Fichier illisible : ${path}.`)
  }
}

export class MailSendCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail send",
      effect: "write",
      summary: "Envoie un e-mail (POST /api/v1/mail/emails) et écrit son identifiant.",
      options: {
        from: { type: "string", description: "expéditeur, d'un domaine vérifié (« Nom <adresse> » accepté)" },
        to: { type: "string", multiple: true, description: "destinataire ; répète l'option pour en mettre plusieurs" },
        subject: { type: "string", description: "objet" },
        text: { type: "string", description: "corps en texte brut" },
        html: { type: "string", description: "corps en HTML" },
        "html-file": { type: "string", description: "fichier du corps en HTML (à la place de --html)", mcp: false },
        "reply-to": { type: "string", description: "adresse de réponse" },
        "idempotency-key": { type: "string", description: "clé d'idempotence : un renvoi avec la même clé n'envoie rien (sans elle, une clé est tirée pour cet envoi)" },
      },
      examples: [
        'basalte mail send --from "Agence <bonjour@exemple.ch>" --to client@exemple.ch --subject "Devis" --text "Bonjour"',
        "basalte mail send --from bonjour@exemple.ch --to a@exemple.ch --to b@exemple.ch --subject Info --html-file mail.html --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = { from: this.need(values, "from"), to: this.needAll(values, "to"), subject: this.need(values, "subject") }
    const file = stringOf(values["html-file"])
    if (file !== undefined && values.html !== undefined) throw usageError("Donne --html ou --html-file, pas les deux.")
    const html = file === undefined ? stringOf(values.html) : readHtml(resolve(ctx.cwd, file))
    const text = stringOf(values.text)
    if (html === undefined && text === undefined) throw usageError("Donne le contenu : --text, --html ou --html-file.")
    const replyTo = stringOf(values["reply-to"])
    // Sans clé donnée, la CLI en tire une pour cet envoi : un nouvel essai après une panne n'envoie pas deux fois.
    const key = stringOf(values["idempotency-key"]) || randomUUID()
    const sent = /** @type {{ id: string }} */ (
      await this.http(ctx, values)("/emails", {
        method: "POST",
        json: { ...body, ...(text === undefined ? {} : { text }), ...(html === undefined ? {} : { html }), ...(replyTo ? { reply_to: replyTo } : {}) },
        headers: { "Idempotency-Key": key },
        retry: "always",
      })
    )
    ctx.output.result(sent, sent.id)
    return 0
  }
}

export class MailListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail list",
      effect: "read",
      summary: "Liste les e-mails envoyés, du plus récent au plus ancien (GET /api/v1/mail/emails).",
      options: {
        limit: { type: "string", description: "nombre d'e-mails par page, de 1 à 100" },
        after: { type: "string", description: "curseur de la page suivante, donné par la page précédente" },
      },
      examples: ["basalte mail list --limit 20", "basalte mail list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), after: stringOf(values.after) }
    const page = /** @type {{ data: Email[], has_more: boolean, next_cursor: string | null }} */ (
      await this.http(ctx, values)("/emails", { query })
    )
    const rows = page.data.map((email) => [email.id, email.created_at, email.last_event, email.to.join(", "), email.subject])
    ctx.output.list(page, rows, "--after")
    return 0
  }
}

export class MailGetCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail get",
      effect: "read",
      summary: "Montre un e-mail envoyé, son état et son contenu (GET /api/v1/mail/emails/{id}).",
      args: [{ name: "id", description: "identifiant de l'e-mail, rendu par `basalte mail send`" }],
      examples: ["basalte mail get <id>", "basalte mail get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const email = /** @type {Email & { text: string | null }} */ (await this.http(ctx, values)(`/emails/${encodeURIComponent(id)}`))
    const lines = [
      `Identifiant : ${email.id}`,
      `État        : ${email.last_event}`,
      `Envoyé le   : ${email.created_at}`,
      `De          : ${email.from}`,
      `À           : ${email.to.join(", ")}`,
      `Objet       : ${email.subject}`,
      ...(email.text ? ["", email.text] : []),
    ]
    ctx.output.result(email, lines.join("\n"))
    return 0
  }
}
