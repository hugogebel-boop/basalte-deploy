// Famille `mail` : l'API unique d'E-mails, `/api/v1/mail/emails` (contrat : `key.openapi.json` du module). Contacts,
// listes, modèles, campagnes et webhooks : `mail-audience.js`, `mail-broadcasts.js`, `mail-webhooks.js`.

import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { basename, resolve } from "node:path"

import { ApiCommand, idArg, pageQuery, paging } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { allOf, defined, HTML_FILE, htmlOf, pairsOf, readJson } from "../options.js"
import { zurich } from "../format.js"

/**
 * @typedef {{ id: string, from: string, to: string[], subject: string, created_at: string, last_event: string,
 *   scheduled_at: string | null }} Email
 */

/** Les options d'un e-mail seul, refusées avec `--batch`. */
const SINGLE = ["from", "to", "cc", "bcc", "subject", "text", "html", "html-file", "reply-to", "template", "var", "tag", "header", "attach", "scheduled-at"]

/** Plafonds des pièces jointes du serveur (`shared/mail/attachments.ts` du module `id`) : 100 fichiers, 40 Mo en base64. */
const MAX_ATTACHMENTS = 100
const MAX_ATTACHMENTS_BYTES = 40_000_000

export class MailSendCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail send",
      effect: "write",
      summary: "Envoie un e-mail (POST /api/v1/mail/emails), ou un lot de 100 au plus (--batch), et écrit les identifiants.",
      options: {
        from: { type: "string", description: "expéditeur, d'un domaine vérifié (« Nom <adresse> » accepté)" },
        to: { type: "string", multiple: true, description: "destinataire ; répète l'option pour en mettre plusieurs" },
        subject: { type: "string", description: "objet" },
        text: { type: "string", description: "corps en texte brut" },
        html: { type: "string", description: "corps en HTML" },
        "html-file": HTML_FILE,
        "reply-to": { type: "string", description: "adresse de réponse" },
        cc: { type: "string", multiple: true, description: "copie ; répétable (50 destinataires au plus, to, cc et bcc réunis)" },
        bcc: { type: "string", multiple: true, description: "copie cachée ; répétable" },
        template: { type: "string", description: "modèle (`basalte mail templates list`) à la place de --text et --html ; son expéditeur et son objet servent par défaut" },
        var: { type: "string", multiple: true, description: "variable du modèle, clé=valeur ; répétable" },
        tag: { type: "string", multiple: true, description: "étiquette nom=valeur, lettres, chiffres, _ et - ; répétable, 10 au plus" },
        header: { type: "string", multiple: true, description: "en-tête « Nom: valeur » ; répétable (From, To, Subject et les autres en-têtes de base sont refusés)" },
        attach: { type: "string", multiple: true, description: "fichier joint ; répétable, 40 Mo au plus en tout une fois encodé", mcp: false },
        "scheduled-at": { type: "string", description: "date d'envoi, ISO 8601 avec fuseau, dans les 30 jours (2026-12-01T09:00:00+01:00)" },
        batch: {
          type: "string",
          description: "fichier JSON d'un lot (POST /api/v1/mail/emails/batch) : la liste des e-mails, ou le corps { emails } tel quel",
          mcp: false,
        },
        "idempotency-key": { type: "string", description: "clé d'idempotence : un renvoi avec la même clé n'envoie rien (sans elle, une clé est tirée pour cet envoi)" },
      },
      examples: [
        'basalte mail send --from "Agence <bonjour@exemple.ch>" --to client@exemple.ch --subject "Devis" --text "Bonjour"',
        "basalte mail send --to client@exemple.ch --template <modèle> --var prenom=Anne --attach devis.pdf",
        "basalte mail send --batch lot.json --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const batch = stringOf(values.batch)
    const json = batch === undefined ? this.single(ctx, values) : this.batch(ctx, values, batch)
    // Sans clé donnée, la CLI en tire une pour cet envoi : un nouvel essai après une panne n'envoie pas deux fois.
    const key = stringOf(values["idempotency-key"]) || randomUUID()
    const sent = /** @type {{ id?: string, data?: { id: string }[] }} */ (
      await this.http(ctx, values)(batch === undefined ? "/emails" : "/emails/batch", {
        method: "POST",
        json,
        headers: { "Idempotency-Key": key },
        retry: "always",
      })
    )
    ctx.output.result(sent, sent.data ? sent.data.map((email) => email.id).join("\n") : sent.id)
    return 0
  }

  /** Le corps d'un e-mail seul. @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  single(ctx, values) {
    const to = this.needAll(values, "to")
    const html = htmlOf(ctx.cwd, values)
    const text = stringOf(values.text)
    const template = stringOf(values.template)
    const variables = pairsOf(values, "var")
    // Les règles du serveur (`sendSchema`), dites avant l'envoi : un modèle remplace le contenu et donne l'expéditeur et l'objet.
    if (template !== undefined && (html !== undefined || text !== undefined)) throw usageError("--template ne se combine pas avec --text, --html ou --html-file.")
    if (variables && template === undefined) throw usageError("--var demande --template.")
    if (template === undefined && html === undefined && text === undefined) throw usageError("Donne le contenu : --text, --html, --html-file ou --template.")
    const from = template === undefined ? this.need(values, "from") : stringOf(values.from)
    const subject = template === undefined ? this.need(values, "subject") : stringOf(values.subject)
    return defined({
      from,
      to,
      subject,
      cc: allOf(values, "cc"),
      bcc: allOf(values, "bcc"),
      reply_to: stringOf(values["reply-to"]) || undefined,
      text,
      html,
      template: template === undefined ? undefined : defined({ id: template, variables: variables && Object.fromEntries(variables) }),
      tags: pairsOf(values, "tag")?.map(([name, value]) => ({ name, value })),
      headers: headersOf(values),
      attachments: attachmentsOf(ctx.cwd, values),
      scheduled_at: stringOf(values["scheduled-at"]),
    })
  }

  /**
   * Le corps d'un lot, lu dans le fichier ; le serveur le valide.
   * @param {import("../command.js").Context} ctx
   * @param {import("../command.js").Values} values
   * @param {string} file
   */
  batch(ctx, values, file) {
    const mixed = SINGLE.filter((name) => values[name] !== undefined)
    if (mixed.length) throw usageError(`--batch prend tout du fichier : retire --${mixed.join(", --")}.`)
    const content = readJson(ctx.cwd, file)
    return Array.isArray(content) ? { emails: content } : content
  }
}

/**
 * Les en-têtes de `--header "Nom: valeur"`, ou `undefined` sans l'option. Le serveur juge les noms permis.
 * @param {import("../command.js").Values} values
 */
function headersOf(values) {
  const headers = allOf(values, "header")?.map((header) => {
    const at = header.indexOf(":")
    if (at < 1) throw usageError(`--header attend « Nom: valeur » (reçu : ${header}).`)
    return [header.slice(0, at).trim(), header.slice(at + 1).trim()]
  })
  return headers && Object.fromEntries(headers)
}

/**
 * Les pièces jointes de `--attach` : le nom du fichier et son contenu en base64. Le serveur déduit le type du nom.
 * Les plafonds du serveur sont vérifiés avant l'envoi : rien ne part pour être refusé.
 * @param {string} cwd
 * @param {import("../command.js").Values} values
 */
function attachmentsOf(cwd, values) {
  const files = allOf(values, "attach")
  if (!files) return undefined
  if (files.length > MAX_ATTACHMENTS) throw usageError(`${MAX_ATTACHMENTS} pièces jointes au plus (reçu : ${files.length}).`)
  const attachments = files.map((file) => {
    /** @type {Buffer} */
    let bytes
    try {
      bytes = readFileSync(resolve(cwd, file))
    } catch {
      throw usageError(`Fichier illisible : ${file}.`)
    }
    return { filename: basename(file), content: bytes.toString("base64") }
  })
  const size = attachments.reduce((sum, attachment) => sum + attachment.content.length, 0)
  if (size > MAX_ATTACHMENTS_BYTES)
    throw usageError(
      `Pièces jointes trop lourdes : ${Math.ceil(size / 100_000) / 10} Mo une fois encodées, 40 Mo au plus par e-mail.`,
      "Retire un fichier, ou envoie un lien de téléchargement à la place.",
    )
  return attachments
}

export class MailListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail list",
      effect: "read",
      summary: "Liste les e-mails envoyés, du plus récent au plus ancien (GET /api/v1/mail/emails).",
      options: paging("after", { before: true }),
      examples: ["basalte mail list --limit 20", "basalte mail list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = pageQuery(values)
    const page = /** @type {{ data: Email[], has_more: boolean, next_cursor: string | null }} */ (
      await this.http(ctx, values)("/emails", { query })
    )
    const rows = page.data.map((email) => [email.id, zurich(email.created_at) ?? "", email.last_event, email.to.join(", "), email.subject])
    ctx.output.list(page, rows, "--after")
    return 0
  }
}

const EMAIL_ID = idArg("identifiant de l'e-mail, rendu par `basalte mail send`")

export class MailGetCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail get",
      effect: "read",
      summary: "Montre un e-mail envoyé, son état et son contenu (GET /api/v1/mail/emails/{id}).",
      args: EMAIL_ID,
      examples: ["basalte mail get <id>", "basalte mail get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const email = /** @type {Email & { text: string | null }} */ (await this.http(ctx, values)(`/emails/${encodeURIComponent(id)}`))
    ctx.output.fields(
      email,
      [
        ["Identifiant", email.id],
        ["État", email.last_event],
        ["Envoyé le", zurich(email.created_at)],
        ["Prévu le", zurich(email.scheduled_at)],
        ["De", email.from],
        ["À", email.to],
        ["Objet", email.subject],
      ],
      email.text ? [email.text] : [],
    )
    return 0
  }
}

export class MailCancelCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail cancel",
      effect: "write",
      summary: "Annule un e-mail programmé, avant son départ (POST /api/v1/mail/emails/{id}/cancel).",
      args: EMAIL_ID,
      examples: ["basalte mail cancel <id>", "basalte mail cancel <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const done = /** @type {{ id: string }} */ (
      await this.http(ctx, values)(`/emails/${encodeURIComponent(id)}/cancel`, { method: "POST", retry: "refused" })
    )
    ctx.output.done(done, `${done.id} annulé.`)
    return 0
  }
}

export class MailRescheduleCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail reschedule",
      effect: "write",
      summary: "Déplace un e-mail programmé à une autre date (PATCH /api/v1/mail/emails/{id}).",
      args: EMAIL_ID,
      options: { at: { type: "string", description: "nouvelle date d'envoi, ISO 8601 (2026-12-01T09:00:00+01:00)" } },
      examples: ["basalte mail reschedule <id> --at 2026-12-01T09:00:00+01:00"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const at = this.need(values, "at")
    // Même date posée deux fois, même état : l'appel se rejoue sans risque.
    const done = /** @type {{ id: string }} */ (
      await this.http(ctx, values)(`/emails/${encodeURIComponent(id)}`, { method: "PATCH", json: { scheduled_at: at } })
    )
    ctx.output.done(done, `${done.id} prévu le ${at}.`)
    return 0
  }
}
