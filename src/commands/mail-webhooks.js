// Webhooks d'E-mails : `/api/v1/mail/webhooks` (contrat : `key.openapi.json` du module). Le secret de signature n'est
// rendu qu'une fois, à la création : la CLI l'écrit alors sur stdout (et dans `--json`), jamais dans `--debug`.

import { ApiCommand, DeleteCommand, FULL_KEY, idArg, paging, withKeyRemedy } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { allOf, defined } from "../options.js"
import { zurich } from "../format.js"

/**
 * @typedef {{ id: string, created_at: string, status: string, endpoint: string, events: string[],
 *   description: string | null, form_ids: string[], signing_secret_last4: string }} Webhook
 */

const EVENTS = "email.sent, email.delivered, email.delivery_delayed, email.bounced, email.complained, email.opened, email.clicked, email.failed, contact.created, contact.updated, contact.deleted, form.response.created"

/** Options communes à la création et à la mise à jour. */
const WEBHOOK_FIELDS = /** @type {import("../api-command.js").Options} */ ({
  endpoint: { type: "string", description: "adresse HTTPS qui reçoit les événements" },
  event: { type: "string", multiple: true, description: `événement à recevoir ; répétable (${EVENTS})` },
  description: { type: "string", description: "description, 120 caractères au plus" },
  "form-id": { type: "string", multiple: true, description: "formulaire dont recevoir les réponses (form.response.created) ; répétable" },
})

/** Le corps avec les noms de champs de l'API. @param {import("../command.js").Values} values */
const webhookBody = (values) =>
  defined({
    endpoint: stringOf(values.endpoint),
    events: allOf(values, "event"),
    description: stringOf(values.description),
    form_ids: allOf(values, "form-id"),
  })

const WEBHOOK_ID = idArg("identifiant du webhook (`basalte mail webhooks list`)")

export class WebhooksListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail webhooks list",
      effect: "read",
      summary: "Liste les webhooks : état, adresse, événements (GET /api/v1/mail/webhooks).",
      examples: ["basalte mail webhooks list", "basalte mail webhooks list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: Webhook[] }} */ (await this.http(ctx, values)("/webhooks"))
    ctx.output.list(page, page.data.map((w) => [w.id, w.status, w.endpoint, w.events.join(",")]), "")
    return 0
  }
}

export class WebhooksGetCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail webhooks get",
      effect: "read",
      summary: "Montre un webhook ; du secret, seulement les 4 derniers caractères (GET /api/v1/mail/webhooks/{id}).",
      args: WEBHOOK_ID,
      examples: ["basalte mail webhooks get <id>", "basalte mail webhooks get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const w = /** @type {Webhook} */ (await this.http(ctx, values)(`/webhooks/${encodeURIComponent(id)}`))
    ctx.output.fields(w, [
      ["Identifiant", w.id],
      ["État", w.status],
      ["Adresse", w.endpoint],
      ["Événements", w.events],
      ["Description", w.description],
      ["Formulaires", w.form_ids],
      ["Secret", `…${w.signing_secret_last4}`],
      ["Créé le", zurich(w.created_at)],
    ])
    return 0
  }
}

export class WebhooksAddCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail webhooks add",
      effect: "write",
      summary: "Crée un webhook (POST /api/v1/mail/webhooks) et écrit son secret de signature, montré cette fois seulement.",
      options: WEBHOOK_FIELDS,
      examples: [
        "basalte mail webhooks add --endpoint https://exemple.ch/hooks/mail --event email.bounced --event email.complained",
        "basalte mail webhooks add --endpoint https://exemple.ch/hooks/mail --event email.delivered --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    this.need(values, "endpoint")
    this.needAll(values, "event")
    // Rejouée après une panne, la création ferait un second webhook au secret perdu : seul un 429 se rejoue.
    const created = /** @type {{ id: string, signing_secret: string }} */ (
      await this.http(ctx, values)("/webhooks", { method: "POST", json: webhookBody(values), retry: "refused" })
    )
    if (!ctx.output.json) ctx.output.info(`Webhook ${created.id} créé. Secret de signature ci-dessous : il ne sera plus montré, garde-le maintenant.`)
    ctx.output.result(created, created.signing_secret)
    return 0
  }
}

export class WebhooksUpdateCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail webhooks update",
      effect: "write",
      summary: "Change un webhook ; un champ absent ne change pas, --event remplace la liste (PATCH /api/v1/mail/webhooks/{id}).",
      args: WEBHOOK_ID,
      options: { ...WEBHOOK_FIELDS, status: { type: "string", description: "enabled (actif) ou disabled (en pause)" } },
      examples: ["basalte mail webhooks update <id> --status disabled", "basalte mail webhooks update <id> --event email.bounced --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const body = { ...webhookBody(values), ...defined({ status: stringOf(values.status) }) }
    if (!Object.keys(body).length) throw usageError("Rien à changer : donne au moins une option.", `Lance \`basalte ${this.name} --help\`.`)
    const done = /** @type {{ id: string }} */ (
      await this.http(ctx, values)(`/webhooks/${encodeURIComponent(id)}`, { method: "PATCH", json: body })
    )
    ctx.output.done(done, `${done.id} mis à jour.`)
    return 0
  }
}

export const webhooksRemove = () =>
  new DeleteCommand("mail", { name: "mail webhooks remove", path: "/webhooks", what: "le webhook", list: "mail webhooks list" })

/**
 * @typedef {{ id: string, event: string, status: "pending" | "success" | "failed", attempts: number,
 *   response_status: number | null, error: string | null, last_attempt_at: string | null,
 *   next_attempt_at: string | null, created_at: string }} Delivery
 */

export class WebhooksDeliveriesCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail webhooks deliveries",
      effect: "read",
      summary:
        "Liste les livraisons d'un webhook : état, événement, essais, dernière réponse, erreur ; jamais le corps envoyé (GET /api/v1/mail/webhooks/{id}/deliveries).",
      args: WEBHOOK_ID,
      options: paging("after"),
      examples: ["basalte mail webhooks deliveries <id>", "basalte mail webhooks deliveries <id> --limit 100 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const query = { limit: stringOf(values.limit), after: stringOf(values.after) }
    const call = this.http(ctx, values)(`/webhooks/${encodeURIComponent(id)}/deliveries`, { query })
    const page = /** @type {{ data: Delivery[], has_more: boolean, next_cursor: string | null }} */ (await withKeyRemedy(call, FULL_KEY.mail))
    const rows = page.data.map((d) => [
      d.id,
      zurich(d.created_at) ?? "",
      d.status,
      d.event,
      `${d.attempts} essai${d.attempts > 1 ? "s" : ""}`,
      d.response_status === null ? "" : `HTTP ${d.response_status}`,
      d.error ?? (d.next_attempt_at ? `prochain essai ${zurich(d.next_attempt_at)}` : ""),
    ])
    ctx.output.list(page, rows, "--after")
    return 0
  }
}
