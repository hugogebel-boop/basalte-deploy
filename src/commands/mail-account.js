// Compte et clés d'E-mails, en lecture : `GET /api/v1/mail/account` et `GET /api/v1/mail/keys` (contrat :
// `key.openapi.json` du module). Clé d'E-mails d'accès complet seulement. Aucune route ne crée ni ne révoque une clé :
// la console, ou `basalte login`.

import { ApiCommand, FULL_KEY, withKeyRemedy } from "../api-command.js"
import { EXIT } from "../errors.js"
import { isInUse } from "./keys.js"
import { zurichDay } from "../format.js"

/**
 * @typedef {{ object: "account", brand_name: string, review: "pending" | "approved",
 *   quota: { daily_limit: number, used_today: number, max_daily_limit: number },
 *   paused: { transactional: boolean, marketing: boolean },
 *   quota_request: { status: "pending" | "approved" | "refused", requested: number, granted: number | null,
 *     note: string | null, created_at: string } | null,
 *   retention: { body_days: number, response_days: number | null, auto_delete: boolean, auto_delete_from: string | null } }} Account
 * @typedef {{ object: "api_key", id: string, name: string, preview: string, permission: "full_access" | "sending_access",
 *   domain_id: string | null, domain_name: string | null, created_by: string, created_at: string,
 *   last_used_at: string | null, expires_at: string | null }} MailKey
 */

const REQUESTS = { pending: "en attente", approved: "accordée", refused: "refusée" }

/** Les envois en pause, ou « aucun ». @param {Account["paused"]} paused */
const pausedOf = (paused) => [paused.transactional ? "transactionnels" : "", paused.marketing ? "campagnes" : ""].filter(Boolean).join(", ") || "aucun"

/** La demande de hausse du quota, en une ligne. @param {Account["quota_request"]} r */
const requestOf = (r) =>
  r && [`${REQUESTS[r.status] ?? r.status} : ${r.requested} par jour demandés`, r.granted === null ? "" : `${r.granted} accordés`, r.note ?? ""].filter(Boolean).join(", ")

/** La conservation des e-mails, en une ligne. @param {Account["retention"]} r */
const retentionOf = (r) =>
  [
    `corps ${r.body_days} jours`,
    r.response_days === null ? "" : `réponses ${r.response_days} jours`,
    r.auto_delete ? `effacement automatique${r.auto_delete_from ? ` depuis le ${r.auto_delete_from}` : ""}` : "",
  ]
    .filter(Boolean)
    .join(", ")

export class MailAccountCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail account",
      effect: "read",
      summary: "Montre le quota et les envois du jour, les pauses, la conservation (GET /api/v1/mail/account).",
      examples: ["basalte mail account", "basalte mail account --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const a = /** @type {Account} */ (await withKeyRemedy(this.http(ctx, values)("/account"), FULL_KEY.mail))
    const { daily_limit: limit, used_today: used, max_daily_limit: max } = a.quota
    ctx.output.fields(a, [
      ["Marque", a.brand_name],
      ["Aujourd'hui", `${used} e-mails envoyés sur ${limit}, reste ${Math.max(limit - used, 0)}`],
      ["Quota maximal", `${max} par jour, sur demande`],
      ["Demande de quota", requestOf(a.quota_request)],
      ["En pause", pausedOf(a.paused)],
      ["Validation", a.review === "approved" ? "faite" : "en attente : seuls les membres de l'organisation reçoivent"],
      ["Conservation", retentionOf(a.retention)],
    ])
    return EXIT.ok
  }
}

export class MailKeysListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail keys list",
      effect: "read",
      summary:
        "Liste les clés d'API d'E-mails de l'organisation : aperçu, accès, nom, domaine d'une clé d'envoi, dernier usage ; « en usage » marque la clé de l'appel (GET /api/v1/mail/keys).",
      examples: ["basalte mail keys list", "basalte mail keys list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { token } = this.access(ctx, values)
    const page = /** @type {{ data: MailKey[] }} */ (await withKeyRemedy(this.http(ctx, values)("/keys"), FULL_KEY.mail))
    const rows = page.data.map((k) => [
      k.id,
      k.preview,
      k.permission === "full_access" ? "accès complet" : "envoi",
      k.name,
      k.domain_id === null ? "" : (k.domain_name ?? "domaine retiré"),
      zurichDay(k.last_used_at) ?? "",
      isInUse(k.preview, token) ? "en usage" : "",
    ])
    ctx.output.list(page, rows, "")
    return EXIT.ok
  }
}
