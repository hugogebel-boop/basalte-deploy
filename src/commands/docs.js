// Famille `docs` : les docs de Documentation, `/api/v1/docs/projects…` (routes : `convex/docs/api.ts` du module `id`,
// fonctions : `keyProjects.ts` et `keyPublications.ts`, formes : `shared/docs/apiSchemas.ts`). Lire demande une clé
// « Lecture » ; synchroniser et la mise en route, « Synchroniser » ; créer, régler et supprimer, « Lecture et
// écriture ». Une doc se désigne par l'identifiant que rend l'API.

import { ApiCommand, idArg, paging, typedConfirmation, typedOptions } from "../api-command.js"
import { stringOf } from "../command.js"
import { BasalteError, usageError } from "../errors.js"
import { grouped, zurich } from "../format.js"
import { allOf, clearable, defined } from "../options.js"
import { align } from "../output.js"
import { pollUntil, waitOptions, waitPlan } from "../wait.js"

/** @template T @typedef {{ data: T[], has_more: boolean, next_cursor: string | null }} Page */

/**
 * @typedef {{ status: "running" | "ok" | "error", at: string, built_at: string | null, pages: number | null,
 *   message: string | null }} LastPublication
 * @typedef {{ id: string, name: string, site_url: string, extra_origins: string[], host_alias: string | null,
 *   repository: string | null, linked_to_host: boolean, core_project_id: string | null,
 *   last_publication: LastPublication | null, theme: { primary: string | null, logo: string | null } | null,
 *   onboarding: { done: string[], completed_at: string | null } | null, created_at: string, syncing?: boolean }} Doc
 * @typedef {{ id: string, created_at: string, trigger: string, status: "running" | "ok" | "error",
 *   finished_at: string | null, built_at: string | null, pages: number | null, chunks_added: number | null,
 *   chunks_removed: number | null, embedded: boolean | null, message: string | null }} Publication
 * @typedef {{ id: string, page: string, kind: "page" | "code", helpful: boolean | null, comment: string | null,
 *   code: string | null, created_at: string }} Feedback
 * @typedef {{ total: number, yes: number, capped: boolean,
 *   pages: { page: string, title: string | null, yes: number, no: number, last: number }[],
 *   comments: { page: string, title: string | null, comment: string, at: number }[],
 *   codeReports: { page: string, title: string | null, comment: string, code: string | null, at: number }[] }} Summary
 */

const DOC_ID = idArg("identifiant de la doc (`basalte docs projects list`)")
const STEPS = ["identify", "configure", "content", "preview", "publish"]

/** L'état d'une publication, en mots. */
const STATUS = /** @type {Record<string, string>} */ ({ running: "en cours", ok: "publiée", error: "en échec" })
/** Ce qui a lancé une relecture. */
const TRIGGER = /** @type {Record<string, string>} */ ({ manual: "à la main", schedule: "planifiée", create: "création", host: "Déploiements" })

/** Le chemin d'une doc. @param {string} id */
const docPath = (id) => `/projects/${encodeURIComponent(id)}`

/** La dernière publication en une ligne. @param {LastPublication | null} last */
const lastOf = (last) => (last ? `${STATUS[last.status] ?? last.status} le ${zurich(last.at)}${last.pages === null ? "" : `, ${grouped(last.pages)} pages`}` : "jamais publiée")

/** Une doc, une ligne par champ. @param {import("../command.js").Context} ctx @param {Doc} d */
const showDoc = (ctx, d) =>
  ctx.output.fields(
    d,
    [
      ["Identifiant", d.id],
      ["Nom", d.name],
      ["Adresse", d.site_url],
      ["Autres origines", d.extra_origins],
      ["Alias de Déploiements", d.host_alias],
      ["Dépôt", d.repository],
      ["Projet de Basalte", d.core_project_id],
      ["Liée à Déploiements", d.linked_to_host ? "oui" : "non"],
      ["Dernière publication", lastOf(d.last_publication)],
      ["Message", d.last_publication?.message],
      ["Synchronisation", d.syncing ? "en cours" : null],
      ["Mise en route", d.onboarding && (d.onboarding.completed_at ? `finie le ${zurich(d.onboarding.completed_at)}` : `faites : ${d.onboarding.done.join(", ") || "aucune"}`)],
      ["Créée le", zurich(d.created_at)],
    ],
  )

export class DocsListCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs projects list",
      effect: "read",
      summary: "Liste les docs : nom, adresse, dernière publication (GET /api/v1/docs/projects).",
      options: paging("cursor"),
      examples: ["basalte docs projects list", "basalte docs projects list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {Page<Doc>} */ (await this.http(ctx, values)("/projects", { query }))
    ctx.output.list(page, page.data.map((d) => [d.id, d.name, d.site_url, lastOf(d.last_publication)]), "--cursor")
    return 0
  }
}

export class DocsGetCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs projects get",
      effect: "read",
      summary: "Montre une doc : adresse, dépôt, lien avec Déploiements, dernière publication, mise en route (GET /api/v1/docs/projects/{id}).",
      args: DOC_ID,
      examples: ["basalte docs projects get <doc>", "basalte docs projects get <doc> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    showDoc(ctx, /** @type {Doc} */ (await this.http(ctx, values)(docPath(this.need(values, "id")))))
    return 0
  }
}

/** Les réglages d'une doc en options, aux noms de l'API en kebab-case. */
const SETTINGS = /** @type {import("../api-command.js").Options} */ ({
  name: { type: "string", description: "nom de la doc" },
  "site-url": { type: "string", description: "adresse publique de la doc, https://…" },
  repository: { type: "string", description: "dépôt GitHub du contenu, propriétaire/nom" },
  "core-project-id": { type: "string", description: "projet de Basalte de la doc" },
})

export class DocsCreateCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs projects create",
      summary: "Crée une doc et écrit son identifiant (POST /api/v1/docs/projects).",
      options: SETTINGS,
      examples: ["basalte docs projects create --name Aide --site-url https://aide.exemple.ch", "basalte docs projects create --name Aide --site-url https://aide.exemple.ch --repository acme/aide --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = defined({
      name: this.need(values, "name"),
      site_url: this.need(values, "site-url"),
      repository: stringOf(values.repository),
      core_project_id: stringOf(values["core-project-id"]),
    })
    // Rejouée après une panne, la création ferait une seconde doc : seul un 429 se rejoue.
    const doc = /** @type {Doc} */ (await this.http(ctx, values)("/projects", { method: "POST", json: body, retry: "refused" }))
    ctx.output.result(doc, doc.id)
    return 0
  }
}

export class DocsUpdateCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs projects update",
      summary: "Change les réglages d'une doc ; une option absente garde sa valeur (PATCH /api/v1/docs/projects/{id}).",
      args: DOC_ID,
      options: {
        ...SETTINGS,
        "core-project-id": { type: "string", description: "projet de Basalte de la doc ; vide : la sort de tout projet" },
        "extra-origin": { type: "string", multiple: true, description: "autre origine autorisée, répétable ; remplace la liste" },
        "clear-extra-origins": { type: "boolean", description: "retire toutes les autres origines" },
      },
      examples: ["basalte docs projects update <doc> --name \"Aide en ligne\"", "basalte docs projects update <doc> --core-project-id \"\""],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const origins = allOf(values, "extra-origin")
    if (origins && values["clear-extra-origins"]) throw usageError("Donne --extra-origin ou --clear-extra-origins, pas les deux.")
    const body = this.changes(
      defined({
        name: stringOf(values.name),
        site_url: stringOf(values["site-url"]),
        repository: stringOf(values.repository),
        core_project_id: clearable(values, "core-project-id"),
        extra_origins: values["clear-extra-origins"] ? [] : origins,
      }),
    )
    const doc = /** @type {Doc} */ (await this.http(ctx, values)(docPath(id), { method: "PATCH", json: body }))
    ctx.output.done(doc, `${doc.name} mise à jour.`)
    return 0
  }
}

export class DocsRemoveCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs projects remove",
      effect: "destructive",
      summary:
        "Supprime une doc, ses publications et ses retours, sans retour possible (DELETE /api/v1/docs/projects/{id}). Dans un terminal, tu recopies le nom ; ailleurs, --yes et --confirm <nom>.",
      args: DOC_ID,
      options: typedOptions("le nom de la doc"),
      examples: ["basalte docs projects remove <doc>", "basalte docs projects remove <doc> --confirm Aide --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const confirm = await typedConfirmation(ctx, values, {
      command: this.name,
      what: "une doc",
      label: "le nom de la doc",
      mismatch: "Nom différent",
      usage: `basalte ${this.name} <doc> --confirm <nom> --yes`,
      read: async () => {
        const doc = /** @type {Doc} */ (await this.http(ctx, values)(docPath(id)))
        return { expected: doc.name, warning: `Supprimer ${doc.name} (${doc.site_url}) : ses publications et les retours des lecteurs partent avec elle. Rien ne les rendra.` }
      },
    })
    // Le serveur compare `confirm` au nom de la doc : un nom faux est refusé, rien n'est supprimé.
    const done = /** @type {{ id: string, deleted: true }} */ (await this.http(ctx, values)(docPath(id), { method: "DELETE", query: { confirm }, retry: "refused" }))
    ctx.output.done(done, `Doc ${confirm} supprimée.`)
    return 0
  }
}

/** La page des publications d'une doc. @param {ReturnType<ApiCommand["http"]>} http @param {string} id @param {Record<string, string | undefined>} query */
const publications = async (http, id, query) => /** @type {Page<Publication>} */ (await http(`${docPath(id)}/publications`, { query }))

export class DocsSyncCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs sync",
      summary: "Relit le site de la doc et la republie, comme « Synchroniser », et écrit l'identifiant de la publication (POST /api/v1/docs/projects/{id}/sync).",
      args: DOC_ID,
      options: waitOptions("la fin de la publication", { interval: 5, timeout: 600 }),
      examples: ["basalte docs sync <doc>", "basalte docs sync <doc> --wait --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const plan = waitPlan(values, { interval: 5, timeout: 600 })
    const http = this.http(ctx, values)
    // Une relecture déjà en cours répond 429 : la CLI le dit tout de suite au lieu d'attendre.
    const started = /** @type {{ id: string, status: "running" }} */ (await http(`${docPath(id)}/sync`, { method: "POST", retry: "never" }))
    if (!values.wait) {
      ctx.output.result(started, started.id)
      return 0
    }
    /** @type {Publication | { id: string, status: "running" }} */
    const first = started
    const done = await pollUntil({
      first,
      read: async () => (await publications(http, id, { limit: "20" })).data.find((p) => p.id === started.id) ?? first,
      done: (p) => p.status !== "running",
      label: (p) => `Publication ${p.id} : ${STATUS[p.status] ?? p.status}`,
      late: (p) => `Publication ${p.id} toujours en cours`,
      interval: plan.interval,
      timeout: plan.timeout,
      deadline: plan.deadline(),
      output: ctx.output,
      remedy: `Suis-la avec \`basalte docs publications ${id}\`.`,
    })
    const publication = /** @type {Publication} */ (done)
    if (publication.status === "error")
      throw new BasalteError("sync_failed", `Publication ${publication.id} en échec${publication.message ? ` : ${publication.message}` : ""}.`, {
        remedy: "Corrige le site ou docs.json, puis relance `basalte docs sync`.",
      })
    if (!ctx.output.json) ctx.output.info(`Doc publiée${publication.pages === null ? "" : ` : ${grouped(publication.pages)} pages`}.`)
    ctx.output.result(publication, publication.id)
    return 0
  }
}

export class DocsPublicationsCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs publications",
      effect: "read",
      summary: "Liste les publications d'une doc, les plus récentes d'abord : état, origine, pages, message (GET /api/v1/docs/projects/{id}/publications).",
      args: DOC_ID,
      options: paging("cursor"),
      examples: ["basalte docs publications <doc>", "basalte docs publications <doc> --limit 5 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = await publications(this.http(ctx, values), this.need(values, "id"), { limit: stringOf(values.limit), cursor: stringOf(values.cursor) })
    const rows = page.data.map((p) => [p.id, zurich(p.created_at) ?? "", TRIGGER[p.trigger] ?? p.trigger, STATUS[p.status] ?? p.status, p.pages === null ? "" : `${grouped(p.pages)} pages`, p.message ?? ""])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

/** L'avis d'un lecteur en mots. @param {Feedback} f */
const verdictOf = (f) => (f.kind === "code" ? "code faux" : f.helpful === true ? "utile" : f.helpful === false ? "pas utile" : "")

export class DocsFeedbackCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs feedback",
      effect: "read",
      summary: "Liste les avis des lecteurs d'une doc, ou avec --summary le tableau des retours de la console (GET /api/v1/docs/projects/{id}/feedback).",
      args: DOC_ID,
      options: { ...paging("cursor"), summary: { type: "boolean", description: "le tableau des retours : par page, derniers commentaires, signalements de code" } },
      examples: ["basalte docs feedback <doc>", "basalte docs feedback <doc> --summary"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    if (values.summary && (values.limit || values.cursor)) throw usageError("--summary ne se pagine pas : retire --limit et --cursor.")
    const http = this.http(ctx, values)
    if (values.summary) {
      const s = /** @type {Summary} */ (await http(`${docPath(id)}/feedback/summary`))
      ctx.output.result(s, summaryText(s))
      return 0
    }
    const page = /** @type {Page<Feedback>} */ (await http(`${docPath(id)}/feedback`, { query: { limit: stringOf(values.limit), cursor: stringOf(values.cursor) } }))
    ctx.output.list(page, page.data.map((f) => [zurich(f.created_at) ?? "", f.page, verdictOf(f), f.comment ?? ""]), "--cursor")
    return 0
  }
}

/** Le tableau des retours en texte. @param {Summary} s */
function summaryText(s) {
  const share = s.total ? ` (${Math.round((s.yes / s.total) * 100)} % utiles)` : ""
  const lines = [`${grouped(s.total)} avis${s.capped ? " ou plus" : ""}, ${grouped(s.yes)} utiles${share}.`]
  if (s.pages.length) lines.push("", ...align([["Page", "Utile", "Pas utile", "Dernier"], ...s.pages.map((p) => [p.title ?? p.page, grouped(p.yes), grouped(p.no), zurich(p.last) ?? ""])]))
  if (s.comments.length) lines.push("", "Derniers commentaires :", ...s.comments.map((c) => `  ${zurich(c.at)}  ${c.title ?? c.page} : ${c.comment}`))
  if (s.codeReports.length) lines.push("", "Code signalé faux :", ...s.codeReports.map((c) => `  ${zurich(c.at)}  ${c.title ?? c.page} : ${c.comment}`))
  return lines.join("\n")
}

export class OnboardingStepCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs onboarding step",
      summary: "Coche une étape de la mise en route d'une doc, ou la décoche avec --undone (POST /api/v1/docs/projects/{id}/onboarding/steps).",
      args: DOC_ID,
      options: {
        step: { type: "string", description: `étape : ${STEPS.join(", ")}` },
        undone: { type: "boolean", description: "décoche l'étape" },
      },
      examples: ["basalte docs onboarding step <doc> --step configure", "basalte docs onboarding step <doc> --step preview --undone"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const step = this.need(values, "step")
    if (!STEPS.includes(step)) throw usageError(`Étape inconnue : ${step}.`, `Donne --step ${STEPS.join(", ")}.`)
    const doc = /** @type {Doc} */ (await this.http(ctx, values)(`${docPath(id)}/onboarding/steps`, { method: "POST", json: { step, done: !values.undone } }))
    ctx.output.done(doc, `Étape ${step} ${values.undone ? "décochée" : "cochée"}.`)
    return 0
  }
}

export class OnboardingFinishCommand extends ApiCommand {
  constructor() {
    super("docs", {
      name: "docs onboarding finish",
      summary: "Termine la mise en route d'une doc, ou la rouvre avec --reopen (POST /api/v1/docs/projects/{id}/onboarding/finish).",
      args: DOC_ID,
      options: { reopen: { type: "boolean", description: "rouvre la mise en route" } },
      examples: ["basalte docs onboarding finish <doc>", "basalte docs onboarding finish <doc> --reopen"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const doc = /** @type {Doc} */ (await this.http(ctx, values)(`${docPath(id)}/onboarding/finish`, { method: "POST", json: { finished: !values.reopen } }))
    ctx.output.done(doc, values.reopen ? "Mise en route rouverte." : "Mise en route terminée.")
    return 0
  }
}
