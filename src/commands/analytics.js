// Famille `analytics sites` : les sites de Statistiques, `/api/v1/analytics/sites…` (routes : `convex/analytics/api.ts`
// du module `id`, fonctions : `keySites.ts`, formes : `shared/analytics/apiSchemas.ts`). Lire demande une clé
// « Lecture » ; ajouter, régler, relancer et supprimer, une clé « Lecture et écriture ». Rapports, temps réel et
// export : `analytics-report.js`.

import { ApiCommand, idArg, paging, typedConfirmation, typedOptions } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { zurich } from "../format.js"
import { allOf, defined, intOf, switchOf } from "../options.js"

/**
 * @typedef {{ id: string, name: string, domain: string, aliases: string[], public_id: string,
 *   engine: "pending" | "ready" | "failed", retention_months: number, ignore_privacy_signals: boolean,
 *   collect_page_titles: boolean, timezone: string, first_event_at: string | null, last_event_at: string | null,
 *   created_at: string }} Site
 * @typedef {Site & { snippet: string }} SiteDetail
 * @typedef {{ data: Site[], has_more: boolean, next_cursor: string | null }} SitePage
 */

export const SITE_ID = idArg("identifiant du site (`basalte analytics sites list`)")

/** L'état du moteur d'un site, en mots. */
const ENGINE = /** @type {Record<string, string>} */ ({ pending: "en préparation", ready: "prêt", failed: "en échec" })

/** Le chemin d'un site. @param {string} id */
export const sitePath = (id) => `/sites/${encodeURIComponent(id)}`

const yesNo = (/** @type {boolean} */ value) => (value ? "oui" : "non")

/** Un site, une ligne par champ. @param {import("../command.js").Context} ctx @param {SiteDetail} s */
const showSite = (ctx, s) =>
  ctx.output.fields(s, [
    ["Identifiant", s.id],
    ["Nom", s.name],
    ["Domaine", s.domain],
    ["Autres domaines", s.aliases],
    ["Moteur", ENGINE[s.engine] ?? s.engine],
    ["Identifiant public", s.public_id],
    ["Conservation", `${s.retention_months} mois`],
    ["Ignore « Ne pas suivre »", yesNo(s.ignore_privacy_signals)],
    ["Titres des pages", yesNo(s.collect_page_titles)],
    ["Fuseau", s.timezone],
    ["Première visite", zurich(s.first_event_at)],
    ["Dernière visite", zurich(s.last_event_at) ?? "aucune visite reçue"],
    ["Ajouté le", zurich(s.created_at)],
  ])

export class SitesListCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics sites list",
      effect: "read",
      summary: "Liste les sites de Statistiques : domaine, nom, moteur, dernière visite (GET /api/v1/analytics/sites).",
      options: paging("cursor"),
      examples: ["basalte analytics sites list", "basalte analytics sites list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {SitePage} */ (await this.http(ctx, values)("/sites", { query }))
    const rows = page.data.map((s) => [s.id, s.domain, s.name, ENGINE[s.engine] ?? s.engine, zurich(s.last_event_at) ?? "aucune visite"])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

export class SitesGetCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics sites get",
      effect: "read",
      summary: "Montre un site : domaines, moteur, conservation, confidentialité, dates des visites (GET /api/v1/analytics/sites/{id}).",
      args: SITE_ID,
      examples: ["basalte analytics sites get <site>", "basalte analytics sites get <site> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    showSite(ctx, /** @type {SiteDetail} */ (await this.http(ctx, values)(sitePath(this.need(values, "id")))))
    return 0
  }
}

export class SitesAddCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics sites add",
      summary: "Ajoute un site et écrit son identifiant ; le moteur se prépare ensuite (POST /api/v1/analytics/sites).",
      args: [{ name: "domaine", description: "le domaine du site, par exemple exemple.ch" }],
      options: { name: { type: "string", description: "nom affiché, s'il diffère du domaine" } },
      examples: ["basalte analytics sites add exemple.ch", "basalte analytics sites add exemple.ch --name \"Mon site\" --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = defined({ domain: this.need(values, "domaine"), name: stringOf(values.name) })
    // Rejoué après une panne, l'ajout répondrait « déjà suivi » : seul un 429 se rejoue.
    const site = /** @type {SiteDetail} */ (await this.http(ctx, values)("/sites", { method: "POST", json: body, retry: "refused" }))
    if (!ctx.output.json) ctx.output.info(`Site ${site.domain} ajouté. La balise à coller : \`basalte analytics sites snippet ${site.id}\`.`)
    ctx.output.result(site, site.id)
    return 0
  }
}

export class SitesUpdateCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics sites update",
      summary: "Change les réglages d'un site ; une option absente garde sa valeur (PATCH /api/v1/analytics/sites/{id}).",
      args: SITE_ID,
      options: {
        name: { type: "string", description: "nom affiché" },
        alias: { type: "string", multiple: true, description: "autre domaine du site, répétable ; remplace la liste" },
        "clear-aliases": { type: "boolean", description: "retire tous les autres domaines" },
        "retention-months": { type: "string", description: "conservation des données : 6, 13 ou 25 mois" },
        "ignore-privacy-signals": { type: "boolean", description: "compte aussi les visiteurs qui demandent « Ne pas suivre »" },
        "respect-privacy-signals": { type: "boolean", description: "ne compte pas les visiteurs qui demandent « Ne pas suivre »" },
        "collect-page-titles": { type: "boolean", description: "garde le titre des pages" },
        "skip-page-titles": { type: "boolean", description: "ne garde pas le titre des pages" },
      },
      examples: ["basalte analytics sites update <site> --retention-months 13", "basalte analytics sites update <site> --alias www.exemple.ch --alias exemple.com"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const aliases = allOf(values, "alias")
    if (aliases && values["clear-aliases"]) throw usageError("Donne --alias ou --clear-aliases, pas les deux.")
    const body = this.changes(
      defined({
        name: stringOf(values.name),
        aliases: values["clear-aliases"] ? [] : aliases,
        retention_months: intOf(values, "retention-months"),
        ignore_privacy_signals: switchOf(values, "ignore-privacy-signals", "respect-privacy-signals"),
        collect_page_titles: switchOf(values, "collect-page-titles", "skip-page-titles"),
      }),
    )
    const site = /** @type {SiteDetail} */ (await this.http(ctx, values)(sitePath(id), { method: "PATCH", json: body }))
    ctx.output.done(site, `${site.domain} mis à jour.`)
    return 0
  }
}

export class SitesRetryCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics sites retry",
      summary: "Relance la préparation d'un site dont le moteur est en échec (POST /api/v1/analytics/sites/{id}/retry).",
      args: SITE_ID,
      examples: ["basalte analytics sites retry <site>"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const site = /** @type {SiteDetail} */ (await this.http(ctx, values)(`${sitePath(id)}/retry`, { method: "POST", retry: "refused" }))
    ctx.output.done(site, `Préparation de ${site.domain} relancée : moteur ${ENGINE[site.engine] ?? site.engine}.`)
    return 0
  }
}

export class SitesSnippetCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics sites snippet",
      effect: "read",
      summary: "Écrit la balise à coller dans le <head> du site, seule sur stdout (GET /api/v1/analytics/sites/{id}/snippet).",
      args: SITE_ID,
      examples: ["basalte analytics sites snippet <site>", "basalte analytics sites snippet <site> | clip"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ public_id: string, snippet: string }} */ (await this.http(ctx, values)(`${sitePath(this.need(values, "id"))}/snippet`))
    ctx.output.result(answer, answer.snippet)
    return 0
  }
}

export class SitesRemoveCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics sites remove",
      effect: "destructive",
      summary:
        "Supprime un site et ses statistiques, sans retour possible (DELETE /api/v1/analytics/sites/{id}). Dans un terminal, tu recopies le domaine ; ailleurs, --yes et --confirm <domaine>.",
      args: SITE_ID,
      options: typedOptions("le domaine du site"),
      examples: ["basalte analytics sites remove <site>", "basalte analytics sites remove <site> --confirm exemple.ch --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const confirm = await typedConfirmation(ctx, values, {
      command: this.name,
      what: "un site",
      label: "le domaine du site",
      mismatch: "Domaine différent",
      usage: `basalte ${this.name} <site> --confirm <domaine> --yes`,
      read: async () => {
        const site = /** @type {SiteDetail} */ (await this.http(ctx, values)(sitePath(id)))
        return { expected: site.domain, warning: `Supprimer ${site.name} (${site.domain}) : ses statistiques partent avec lui. Rien ne les rendra.` }
      },
    })
    // Le serveur compare `confirm` au domaine du site : un domaine faux est refusé, rien n'est supprimé.
    const done = /** @type {{ id: string, deleted: true }} */ (
      await this.http(ctx, values)(sitePath(id), { method: "DELETE", query: { confirm }, retry: "refused" })
    )
    ctx.output.done(done, `Site ${confirm} supprimé.`)
    return 0
  }
}
