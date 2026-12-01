// Famille `status pages` et `status components` : une page de statut et ses composants, `/api/v1/status/pages…`
// (routes : `convex/status/api.ts` du module `id`, corps : `shared/status/apiPageSchemas.ts`). Les écritures demandent
// une clé « Écriture » (remède du 403 : `ApiCommand.http`). Retirer une page du public ou la supprimer coupe son
// adresse publique : confirmation, qui nomme la page.

import { ApiCommand, idArg } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { allOf, bodyFromFile, clearable, defined, FROM_FILE, intOf, pairsOf, switchOf } from "../options.js"
import { confirm, YES } from "../stdin.js"
import { zurich } from "../format.js"

/**
 * @typedef {{ id: string, name: string, slug: string, url: string, published: boolean, subscriptions_enabled: boolean,
 *   website: string | null, accent_color: string, theme: string, component_history: string,
 *   incident_history_layout: string, incident_history_days: number, no_incident_message: string | null,
 *   support_url: string | null, email_sender_name: string | null, email_reply_to: string | null,
 *   message_templates: { status: string, body: string }[], core_project_id: string | null,
 *   custom_domain: { hostname: string, status: string } | null, component_count: number, created_at: string | null }} PageDetail
 * @typedef {{ id: string, name: string, description: string | null, group: string | null, position: number,
 *   hidden: boolean, monitor_ids: string[] }} Component
 * @typedef {{ id: string | null, message: string }} Outcome
 */

/** Le chemin d'une page. @param {string} id */
export const pagePath = (id) => `/pages/${encodeURIComponent(id)}`

export const PAGE_ARG = { name: "page", description: "identifiant de la page de statut (`basalte status pages list`)" }
const PAGE_ID = idArg("identifiant de la page de statut (`basalte status pages list`)")

/**
 * La page lue avant un geste qui coupe son adresse publique : la question la nomme.
 * @param {ReturnType<ApiCommand["http"]>} http
 * @param {string} id
 */
const readPage = async (http, id) => /** @type {PageDetail} */ (await http(pagePath(id)))

export class PagesGetCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages get",
      effect: "read",
      summary: "Montre une page de statut : adresse, publication, domaine, affichage, e-mails aux abonnés (GET /api/v1/status/pages/{id}).",
      args: PAGE_ID,
      examples: ["basalte status pages get <id>", "basalte status pages get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const p = await readPage(this.http(ctx, values), this.need(values, "id"))
    ctx.output.fields(p, [
      ["Identifiant", p.id],
      ["Nom", p.name],
      ["Adresse", p.url],
      ["Slug", p.slug],
      ["État", p.published ? "publiée" : "brouillon"],
      ["Domaine", p.custom_domain && `${p.custom_domain.hostname} (${p.custom_domain.status})`],
      ["Abonnements", p.subscriptions_enabled ? "ouverts" : "fermés"],
      ["Composants", p.component_count],
      ["Site", p.website],
      ["Couleur", p.accent_color],
      ["Thème", p.theme],
      ["Disponibilité", p.component_history],
      ["Historique", `${p.incident_history_layout}, ${p.incident_history_days} jours`],
      ["Sans incident", p.no_incident_message],
      ["Support", p.support_url],
      ["Expéditeur", p.email_sender_name],
      ["Réponse à", p.email_reply_to],
      ["Modèles", p.message_templates.map((t) => t.status)],
      ["Projet", p.core_project_id],
      ["Créée le", zurich(p.created_at)],
    ])
    return 0
  }
}

export class PagesCreateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages create",
      effect: "write",
      summary: "Crée une page de statut, pas encore publiée, et écrit son identifiant (POST /api/v1/status/pages).",
      options: {
        name: { type: "string", description: "nom, 100 caractères au plus" },
        slug: { type: "string", description: "adresse de la page publique : lettres minuscules, chiffres et tirets, 48 au plus" },
        "core-project-id": { type: "string", description: "projet de Basalte auquel relier la page" },
      },
      examples: ["basalte status pages create --name Atelier --slug atelier", "basalte status pages create --name Atelier --slug atelier --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = { name: this.need(values, "name"), slug: this.need(values, "slug"), ...defined({ core_project_id: stringOf(values["core-project-id"]) }) }
    // Rejouée après une panne, la création répondrait que l'adresse est prise : seul un 429 se rejoue.
    const created = /** @type {Outcome} */ (await this.http(ctx, values)("/pages", { method: "POST", json: body, retry: "refused" }))
    if (!ctx.output.json) ctx.output.info(created.message)
    ctx.output.result(created, created.id ?? "")
    return 0
  }
}

/** Les réglages d'une page en options, aux noms de l'API ; un texte vide efface un champ facultatif. */
const PAGE_FIELDS = /** @type {import("../api-command.js").Options} */ ({
  name: { type: "string", description: "nom, 100 caractères au plus" },
  slug: { type: "string", description: "adresse de la page publique ; l'ancienne cesse de répondre" },
  website: { type: "string", description: "site de l'entreprise, lien du logo (\"\" l'efface)" },
  subscriptions: { type: "boolean", description: "ouvre les abonnements par e-mail" },
  "no-subscriptions": { type: "boolean", description: "ferme les abonnements par e-mail" },
  "accent-color": { type: "string", description: "couleur d'accent, #rrggbb" },
  theme: { type: "string", description: "system, light ou dark" },
  "component-history": { type: "string", description: "barres de disponibilité : bars_percent, bars ou none" },
  "incident-history-layout": { type: "string", description: "historique des incidents : list ou calendar" },
  "incident-history-days": { type: "string", description: "période de l'historique des incidents, en jours" },
  "no-incident-message": { type: "string", description: "message quand tout va bien, 300 caractères au plus (\"\" l'efface)" },
  "support-url": { type: "string", description: "page de support en https, ou mailto: (\"\" l'efface)" },
  "email-sender-name": { type: "string", description: "nom d'expéditeur des e-mails aux abonnés (\"\" l'efface)" },
  "email-reply-to": { type: "string", description: "adresse de réponse des e-mails aux abonnés (\"\" l'efface)" },
  template: { type: "string", multiple: true, description: "modèle de message, statut=texte ; répétable, remplace la liste entière" },
  "core-project-id": { type: "string", description: "projet de Basalte relié (\"\" retire le lien)" },
  "from-file": FROM_FILE,
})

/** Le corps d'une mise à jour : `--from-file`, complété par les options. @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
function pageBody(ctx, values) {
  return {
    ...bodyFromFile(ctx.cwd, values),
    ...defined({
      name: stringOf(values.name),
      slug: stringOf(values.slug),
      website: clearable(values, "website"),
      subscriptions_enabled: switchOf(values, "subscriptions", "no-subscriptions"),
      accent_color: stringOf(values["accent-color"]),
      theme: stringOf(values.theme),
      component_history: stringOf(values["component-history"]),
      incident_history_layout: stringOf(values["incident-history-layout"]),
      incident_history_days: intOf(values, "incident-history-days"),
      no_incident_message: clearable(values, "no-incident-message"),
      support_url: clearable(values, "support-url"),
      email_sender_name: clearable(values, "email-sender-name"),
      email_reply_to: clearable(values, "email-reply-to"),
      message_templates: pairsOf(values, "template")?.map(([status, body]) => ({ status, body })),
      core_project_id: clearable(values, "core-project-id"),
    }),
  }
}

export class PagesUpdateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages update",
      effect: "write",
      summary: "Change une page de statut ; un champ absent ne change pas (PATCH /api/v1/status/pages/{id}).",
      args: PAGE_ID,
      options: PAGE_FIELDS,
      examples: [
        'basalte status pages update <id> --accent-color "#112233" --theme dark',
        'basalte status pages update <id> --no-incident-message "" --template "resolved=Tout est rentré dans l\'ordre."',
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const body = this.changes(pageBody(ctx, values))
    const done = /** @type {Outcome} */ (await this.http(ctx, values)(pagePath(id), { method: "PATCH", json: body }))
    ctx.output.done(done, done.message)
    return 0
  }
}

export class PagesPublishCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages publish",
      effect: "write",
      summary: "Publie une page de statut : elle répond à son adresse publique (POST /api/v1/status/pages/{id}/publish).",
      args: PAGE_ID,
      examples: ["basalte status pages publish <id>", "basalte status pages publish <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    // Publier une page publiée ne change rien : l'appel se rejoue sans risque.
    const done = /** @type {Outcome} */ (await this.http(ctx, values)(`${pagePath(id)}/publish`, { method: "POST", retry: "always" }))
    ctx.output.done(done, done.message)
    return 0
  }
}

/** `unpublish` et `delete` : la page est lue, nommée dans la question, puis l'appel. */
class PageCutCommand extends ApiCommand {
  /**
   * @param {{ verb: "unpublish" | "delete", summary: string, question: (p: PageDetail) => string }} spec
   */
  constructor(spec) {
    const method = spec.verb === "delete" ? "DELETE" : "POST"
    super("status", {
      name: `status pages ${spec.verb}`,
      effect: "destructive",
      summary: `${spec.summary} (${method} /api/v1/status/pages/{id}${spec.verb === "delete" ? "" : "/unpublish"}).`,
      args: PAGE_ID,
      options: { yes: YES },
      examples: [`basalte status pages ${spec.verb} <id>`, `basalte status pages ${spec.verb} <id> --yes --json`],
    })
    this.spec = spec
    this.method = method
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    await confirm(ctx, values, this.spec.question(await readPage(http, id)), this.name)
    const path = this.spec.verb === "delete" ? pagePath(id) : `${pagePath(id)}/unpublish`
    // Une suppression rejouée après une panne répondrait 404 : seul un 429 se rejoue.
    const done = /** @type {Outcome} */ (await http(path, { method: this.method, retry: "refused" }))
    ctx.output.done(done, done.message)
    return 0
  }
}

export const pagesUnpublish = () =>
  new PageCutCommand({
    verb: "unpublish",
    summary: "Retire une page de statut du public : son adresse ne répond plus",
    question: (p) => `Retirer la page « ${p.name} » du public ? ${p.url} ne répondra plus.`,
  })

export const pagesDelete = () =>
  new PageCutCommand({
    verb: "delete",
    summary: "Supprime une page de statut avec ses incidents et ses abonnés, sans retour possible",
    question: (p) => `Supprimer la page « ${p.name} » avec ses incidents et ses abonnés ? ${p.url} ne répondra plus. C'est sans retour.`,
  })

// --- Composants ---

const COMPONENT_ARG = { name: "composant", description: "identifiant du composant (`basalte status components list <page>`)" }

/** Le chemin des composants d'une page, ou d'un composant. @param {string} page @param {string} [component] */
const componentPath = (page, component) => `${pagePath(page)}/components${component === undefined ? "" : `/${encodeURIComponent(component)}`}`

export class ComponentsListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status components list",
      effect: "read",
      summary: "Liste les composants d'une page, masqués compris, dans l'ordre affiché (GET /api/v1/status/pages/{page}/components).",
      args: [PAGE_ARG],
      examples: ["basalte status components list <page>", "basalte status components list <page> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const list = /** @type {{ data: Component[] }} */ (await this.http(ctx, values)(componentPath(this.need(values, "page"))))
    const rows = list.data.map((c) => [c.id, c.hidden ? "masqué" : "visible", c.group ?? "", c.name, `${c.monitor_ids.length} moniteur${c.monitor_ids.length > 1 ? "s" : ""}`])
    ctx.output.list(list, rows, "")
    return 0
  }
}

const COMPONENT_FIELDS = /** @type {import("../api-command.js").Options} */ ({
  name: { type: "string", description: "nom, 100 caractères au plus" },
  description: { type: "string", description: "description, 500 caractères au plus" },
  group: { type: "string", description: "section de la page" },
  "monitor-id": { type: "string", multiple: true, description: "moniteur suivi, le pire état l'emporte ; répétable" },
})

export class ComponentsAddCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status components add",
      effect: "write",
      summary: "Ajoute un composant à une page et écrit son identifiant (POST /api/v1/status/pages/{page}/components).",
      args: [PAGE_ARG],
      options: COMPONENT_FIELDS,
      examples: ["basalte status components add <page> --name Paiement --monitor-id <moniteur>", "basalte status components add <page> --name API --group Services --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = this.need(values, "page")
    const body = {
      name: this.need(values, "name"),
      ...defined({ description: stringOf(values.description), group: stringOf(values.group), monitor_ids: allOf(values, "monitor-id") }),
    }
    // Rejouée après une panne, la création ferait un second composant : seul un 429 se rejoue.
    const created = /** @type {Outcome} */ (await this.http(ctx, values)(componentPath(page), { method: "POST", json: body, retry: "refused" }))
    if (!ctx.output.json) ctx.output.info(created.message)
    ctx.output.result(created, created.id ?? "")
    return 0
  }
}

export class ComponentsUpdateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status components update",
      effect: "write",
      summary: "Change un composant ; un champ absent ne change pas (PATCH /api/v1/status/pages/{page}/components/{composant}).",
      args: [PAGE_ARG, COMPONENT_ARG],
      options: {
        ...COMPONENT_FIELDS,
        description: { type: "string", description: "description, 500 caractères au plus (\"\" l'efface)" },
        group: { type: "string", description: "section de la page (\"\" l'en sort)" },
        "monitor-id": { type: "string", multiple: true, description: "moniteur suivi ; répétable, remplace la liste" },
        hidden: { type: "boolean", description: "masque le composant : hors de la page publique et du choix des abonnés" },
        visible: { type: "boolean", description: "remontre un composant masqué" },
        move: { type: "string", description: "up ou down : déplace d'un cran dans l'ordre affiché" },
      },
      examples: ["basalte status components update <page> <composant> --hidden", "basalte status components update <page> <composant> --move up --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const [page, component] = [this.need(values, "page"), this.need(values, "composant")]
    const move = stringOf(values.move)
    if (move !== undefined && move !== "up" && move !== "down") throw usageError(`--move attend up ou down (reçu : ${move}).`)
    const body = this.changes(
      defined({
        name: stringOf(values.name),
        description: clearable(values, "description"),
        group: clearable(values, "group"),
        monitor_ids: allOf(values, "monitor-id"),
        hidden: switchOf(values, "hidden", "visible"),
        move,
      }),
    )
    const done = /** @type {Outcome} */ (await this.http(ctx, values)(componentPath(page, component), { method: "PATCH", json: body }))
    ctx.output.done(done, done.message)
    return 0
  }
}

export class ComponentsRemoveCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status components remove",
      effect: "destructive",
      summary: "Retire un composant de sa page (DELETE /api/v1/status/pages/{page}/components/{composant}).",
      args: [PAGE_ARG, COMPONENT_ARG],
      options: { yes: YES },
      examples: ["basalte status components remove <page> <composant>", "basalte status components remove <page> <composant> --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const [page, component] = [this.need(values, "page"), this.need(values, "composant")]
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Retirer le composant ${component} de la page ${page} ? Son historique ne s'affichera plus.`, this.name)
    // Rejoué après une panne, le retrait répondrait 404 : seul un 429 se rejoue.
    const done = /** @type {Outcome} */ (await http(componentPath(page, component), { method: "DELETE", retry: "refused" }))
    ctx.output.done(done, done.message)
    return 0
  }
}
