// Famille `status pages domain` et `status subscribers` : le domaine propre d'une page de statut et ses abonnés,
// `/api/v1/status/pages/:id/domain…` et `…/subscribers…` (routes : `convex/status/api.ts` du module `id`, formes :
// `shared/status/apiPageSchemas.ts`). Tout demande une clé « Écriture », lectures comprises : la réponse porte la
// valeur du TXT de preuve, ou des adresses e-mail. Même parcours que `domains` et `mail domains` : table des
// enregistrements, `verify --wait`, code 1 tant que le domaine n'est pas vérifié. Une adresse d'abonné ne sort que
// dans la sortie de `subscribers list`, jamais dans `--debug` (qui n'écrit que le chemin).

import { ApiCommand, paging } from "../api-command.js"
import { stringOf } from "../command.js"
import { BasalteError, EXIT } from "../errors.js"
import { align } from "../output.js"
import { confirm, YES } from "../stdin.js"
import { pollUntil, waitOptions, waitPlan } from "../wait.js"
import { PAGE_ARG, pagePath } from "./status-pages.js"
import { zurich, zurichDay } from "../format.js"

/**
 * @typedef {{ type: string, name: string, fqdn: string, value: string,
 *   status: "failed" | "not_started" | "pending" | "verified" | null, purpose: "verification" | "provider" | "pointing" }} PageRecord
 * @typedef {{ hostname: string, status: "pending" | "verified" | "error", added_at: string | null,
 *   last_checked_at: string | null, error: string | null, failures: number, records: PageRecord[] }} PageDomain
 * @typedef {{ available: boolean, domain: PageDomain | null }} DomainView
 * @typedef {{ id: string | null, message: string }} Outcome
 */

// La vérification part en tâche de fond et l'API la limite par page : la CLI la lance une fois, puis relit l'état.
const WAIT = { interval: 15, timeout: 600 }

const PURPOSES = { verification: "preuve", provider: "hébergeur", pointing: "pointage" }
const RECORD_STATES = { verified: "ok", pending: "en attente", not_started: "pas commencé", failed: "échec" }

/** Les enregistrements en table alignée : rôle, type, nom, nom complet, valeur, état. @param {PageRecord[]} records */
function recordsTable(records) {
  if (!records.length) return []
  const rows = records.map((r) => [PURPOSES[r.purpose] ?? r.purpose, r.type, r.name, r.fqdn, r.value, r.status === null ? "" : (RECORD_STATES[r.status] ?? r.status)])
  return align([["RÔLE", "TYPE", "NOM", "NOM COMPLET", "VALEUR", "ÉTAT"], ...rows])
}

/** Le chemin du domaine d'une page. @param {string} page */
const domainPath = (page) => `${pagePath(page)}/domain`

/**
 * Le domaine de la page, ou une erreur « introuvable » si elle n'en a pas.
 * @param {ReturnType<ApiCommand["http"]>} http
 * @param {string} page
 */
async function readDomain(http, page) {
  const view = /** @type {DomainView} */ (await http(domainPath(page)))
  if (view.domain) return { view, domain: view.domain }
  throw new BasalteError("not_found", `La page ${page} n'a pas de domaine propre.`, {
    exit: EXIT.notFound,
    remedy: `Pose-le : \`basalte status pages domain set ${page} <nom>\`.`,
  })
}

/** Les champs du domaine, puis ses enregistrements. @param {import("../command.js").Context} ctx @param {DomainView} view @param {PageDomain} d */
function showDomain(ctx, view, d) {
  ctx.output.fields(
    view,
    [
      ["Domaine", d.hostname],
      ["État", d.status],
      ["Erreur", d.error],
      ["Contrôles ratés", d.failures || null],
      ["Ajouté le", zurich(d.added_at)],
      ["Dernier contrôle", zurich(d.last_checked_at)],
    ],
    recordsTable(d.records),
  )
}

const ARGS = [PAGE_ARG]

export class PageDomainGetCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages domain get",
      effect: "read",
      summary: "Montre le domaine propre d'une page : état, erreur, enregistrements DNS et leur état (GET /api/v1/status/pages/{page}/domain).",
      args: ARGS,
      examples: ["basalte status pages domain get <page>", "basalte status pages domain get <page> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = this.need(values, "page")
    const view = /** @type {DomainView} */ (await this.http(ctx, values)(domainPath(page)))
    if (view.domain) showDomain(ctx, view, view.domain)
    else {
      if (!ctx.output.json)
        ctx.output.info(
          view.available
            ? `Aucun domaine propre sur cette page. Pose-le : \`basalte status pages domain set ${page} <nom>\`.`
            : "Les domaines propres ne sont pas encore ouverts sur ce déploiement de Basalte.",
        )
      ctx.output.result(view)
    }
    return EXIT.ok
  }
}

export class PageDomainSetCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages domain set",
      effect: "write",
      summary:
        "Pose un domaine propre sur une page et écrit les enregistrements DNS à créer chez ton fournisseur (PUT /api/v1/status/pages/{page}/domain, puis GET).",
      args: [...ARGS, { name: "nom", description: "sous-domaine de ton entreprise, par exemple status.exemple.ch" }],
      examples: ["basalte status pages domain set <page> status.exemple.ch", "basalte status pages domain set <page> status.exemple.ch --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const [page, hostname] = [this.need(values, "page"), this.need(values, "nom")]
    const http = this.http(ctx, values)
    // Rejouée après une panne, la pose répondrait que la page a déjà un domaine : seul un 429 se rejoue.
    const done = /** @type {Outcome} */ (await http(domainPath(page), { method: "PUT", json: { hostname }, retry: "refused" }))
    const { view, domain } = await readDomain(http, page)
    const { output } = ctx
    if (output.json) output.result({ ...done, ...view })
    else {
      output.stdout.write(`${recordsTable(domain.records).join("\n")}\n`)
      output.info(`Crée ces enregistrements chez ton fournisseur DNS, puis lance \`basalte status pages domain verify ${page} --wait\`.`)
    }
    return EXIT.ok
  }
}

export class PageDomainVerifyCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages domain verify",
      effect: "write",
      summary:
        "Lance la vérification DNS du domaine d'une page, puis montre l'état de chaque enregistrement (POST /api/v1/status/pages/{page}/domain/verify, puis GET). Code 0 si le domaine est vérifié, 1 sinon.",
      args: ARGS,
      options: waitOptions("qu'il soit vérifié", WAIT),
      examples: ["basalte status pages domain verify <page>", "basalte status pages domain verify <page> --wait --timeout 1800"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = this.need(values, "page")
    const plan = waitPlan(values, WAIT)
    const http = this.http(ctx, values)
    // L'API limite les vérifications d'une page : une seule relance, jamais rejouée après une panne.
    await http(`${domainPath(page)}/verify`, { method: "POST", retry: "refused" })
    let { view, domain } = await readDomain(http, page)
    if (values.wait) {
      // Un domaine en erreur peut encore passer : seule la vérification arrête l'attente.
      view = await pollUntil({
        first: view,
        read: async () => (await readDomain(http, page)).view,
        done: (v) => v.domain?.status === "verified",
        label: (v) => `${v.domain?.hostname} : ${v.domain?.status}${v.domain?.error ? `, ${v.domain.error}` : ""}`,
        late: (v) => `${v.domain?.hostname} toujours ${v.domain?.status}`,
        ...plan,
        deadline: plan.deadline(),
        output: ctx.output,
        remedy: `Vérifie les enregistrements chez ton fournisseur DNS (\`basalte status pages domain get ${page}\`), puis relance \`basalte status pages domain verify ${page} --wait\`.`,
      })
      domain = /** @type {PageDomain} */ (view.domain)
    }
    showDomain(ctx, view, domain)
    return domain.status === "verified" ? EXIT.ok : EXIT.error
  }
}

export class PageDomainRemoveCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status pages domain remove",
      effect: "destructive",
      summary: "Retire le domaine propre d'une page : elle ne répond plus que sur son adresse status.hgdc.ch (DELETE /api/v1/status/pages/{page}/domain).",
      args: ARGS,
      options: { yes: YES },
      examples: ["basalte status pages domain remove <page>", "basalte status pages domain remove <page> --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = this.need(values, "page")
    const http = this.http(ctx, values)
    const { domain } = await readDomain(http, page)
    await confirm(ctx, values, `Retirer ${domain.hostname} de la page ${page} ? La page ne répondra plus sur ${domain.hostname}.`, this.name)
    // Rejoué après une panne, le retrait répondrait que la page n'a plus de domaine : seul un 429 se rejoue.
    const done = /** @type {Outcome} */ (await http(domainPath(page), { method: "DELETE", retry: "refused" }))
    ctx.output.done(done, done.message)
    return EXIT.ok
  }
}

// --- Abonnés ---

/** @typedef {{ id: string, email: string, status: "pending" | "confirmed", created_at: string | null, confirmed_at: string | null, components: number | null }} Subscriber */

/** Le chemin des abonnés d'une page, ou d'un abonné. @param {string} page @param {string} [id] */
const subscribersPath = (page, id) => `${pagePath(page)}/subscribers${id === undefined ? "" : `/${encodeURIComponent(id)}`}`

export class SubscribersListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status subscribers list",
      effect: "read",
      summary:
        "Liste les abonnés d'une page : état, adresse e-mail, date, composants suivis (GET /api/v1/status/pages/{page}/subscribers). Des données personnelles : la commande seule les montre.",
      args: ARGS,
      options: {
        status: { type: "string", description: "pending (à confirmer) ou confirmed" },
        search: { type: "string", description: "début de l'adresse e-mail" },
        ...paging("cursor"),
      },
      examples: ["basalte status subscribers list <page>", "basalte status subscribers list <page> --status confirmed --limit 100 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = this.need(values, "page")
    const query = { status: stringOf(values.status), search: stringOf(values.search), limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const list = /** @type {{ data: Subscriber[], has_more: boolean, next_cursor: string | null }} */ (await this.http(ctx, values)(subscribersPath(page), { query }))
    const rows = list.data.map((s) => [
      s.id,
      s.status === "confirmed" ? "confirmé" : "à confirmer",
      s.email,
      zurichDay(s.confirmed_at ?? s.created_at) ?? "",
      s.components === null ? "tous les composants" : `${s.components} composant${s.components > 1 ? "s" : ""}`,
    ])
    ctx.output.list(list, rows, "--cursor")
    return EXIT.ok
  }
}

export class SubscribersRemoveCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status subscribers remove",
      effect: "destructive",
      summary: "Retire un abonné d'une page : il ne reçoit plus ses e-mails (DELETE /api/v1/status/pages/{page}/subscribers/{id}).",
      args: [...ARGS, { name: "id", description: "identifiant de l'abonné (`basalte status subscribers list <page>`)" }],
      options: { yes: YES },
      examples: ["basalte status subscribers remove <page> <id>", "basalte status subscribers remove <page> <id> --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const [page, id] = [this.need(values, "page"), this.need(values, "id")]
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Retirer l'abonné ${id} de la page ${page} ? Il ne recevra plus ses e-mails.`, this.name)
    // Rejoué après une panne, le retrait répondrait 404 : seul un 429 se rejoue.
    const done = /** @type {Outcome} */ (await http(subscribersPath(page, id), { method: "DELETE", retry: "refused" }))
    ctx.output.done(done, done.message)
    return EXIT.ok
  }
}
