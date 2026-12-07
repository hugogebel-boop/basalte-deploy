// Tickets, réservés à l'équipe HGDC : `/api/v1/org/tickets/…` (routes `staff` de `convex/tickets/api.ts` du module
// `id`, fonctions : `convex/tickets/keyApi.ts`, ADR 0030 et 0031 de basalte). Seul le jeton personnel d'un compte de
// l'équipe y passe, en lecture comme en écriture ; l'organisation est celle de --org. Un projet suivi se désigne par
// son slug (`basalte`), un ticket par sa clé (`BAS-12`). Ici, les tickets ; les projets suivis et les heures sont dans
// `tickets-boards.js`.

import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { zurichDay } from "../format.js"
import { allOf, bodyFromFile, clearable, defined, FROM_FILE, intOf } from "../options.js"
import { confirm, YES } from "../stdin.js"
import { StaffWriteCommand } from "./billing-writes.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/** @typedef {import("../command.js").OptionSpec} OptionSpec */
/**
 * @typedef {{ id: string, key: string, number: number, title: string, detail: string | null, type: string, status: string,
 *   priority: string, parentId: string | null, version: string | null, link: string | null, dueOn: string | null,
 *   steps: { label: string, done: boolean }[], assignee: string | null, report: string | null, doneAt: number | null,
 *   createdAt: number }} Item
 */

/** Mère des commandes de Tickets : le jeton personnel de l'équipe HGDC, sous `/api/v1/org/tickets`. */
export class TicketsCommand extends StaffWriteCommand {
  /** @param {ConstructorParameters<typeof StaffWriteCommand>[0]} spec */
  constructor(spec) {
    super(spec, "/api/v1/org/tickets")
  }
}

/** Un segment d'adresse. @param {string} base @param {string} id @param {string} [suffix] */
export const pathOf = (base, id, suffix = "") => `${base}/${encodeURIComponent(id)}${suffix}`

export const STATUS = /** @type {Record<string, string>} */ ({ backlog: "backlog", afaire: "à faire", encours: "en cours", revue: "en revue", fait: "fait" })
const TYPE = /** @type {Record<string, string>} */ ({ tache: "tâche", bug: "bug", idee: "idée", objectif: "objectif" })
const PRIORITY = /** @type {Record<string, string>} */ ({ basse: "basse", normale: "normale", haute: "haute" })

/**
 * La valeur d'une option à choix fermé, ou `undefined` sans elle ; une autre valeur : erreur d'usage, avant tout appel.
 * @param {Values} values
 * @param {string} name
 * @param {Record<string, string>} allowed
 */
export function choiceOf(values, name, allowed) {
  const value = stringOf(values[name])
  if (value !== undefined && !(value in allowed)) throw usageError(`--${name} attend ${Object.keys(allowed).join(", ")} (reçu : ${value}).`)
  return value
}

/** L'argument `<projet>` : le slug d'un projet suivi. */
export const BOARD_ARG = [{ name: "projet", description: "slug du projet suivi (`basalte tickets projects list`)" }]
const KEY_ARG = [{ name: "ticket", description: "clé du ticket, comme BAS-12" }]

/**
 * Les champs d'un ticket, communs à `create` et `update`. `--step` : à la création, la liste des étapes ; à la
 * modification, des étapes ajoutées à la fin.
 */
const ITEM_OPTIONS = /** @type {Record<string, OptionSpec>} */ ({
  detail: { type: "string", description: "détail du ticket" },
  type: { type: "string", description: "tache, bug, idee ou objectif (défaut : tache)" },
  status: { type: "string", description: "backlog, afaire, encours, revue ou fait (défaut : afaire)" },
  priority: { type: "string", description: "basse, normale ou haute (défaut : normale)" },
  due: { type: "string", description: "échéance AAAA-MM-JJ" },
  assignee: { type: "string", description: "à qui le ticket est confié : un nom, comme claude" },
  version: { type: "string", description: "version visée" },
  link: { type: "string", description: "lien en https://" },
  parent: { type: "string", description: "identifiant de l'objectif qui regroupe le ticket (champ id de `tickets get`)" },
  "from-file": FROM_FILE,
})

/**
 * Le corps d'un ticket : `--from-file`, complété par les options. `clear` : un texte vide (`--assignee ""`) vide le
 * champ, à la modification seulement.
 * @param {Context} ctx
 * @param {Values} values
 * @param {boolean} clear
 */
function itemBody(ctx, values, clear) {
  const text = clear ? clearable : (/** @type {Values} */ v, /** @type {string} */ name) => stringOf(v[name])
  return {
    ...bodyFromFile(ctx.cwd, values),
    ...defined({
      title: stringOf(values.title),
      detail: text(values, "detail"),
      type: choiceOf(values, "type", TYPE),
      status: choiceOf(values, "status", STATUS),
      priority: choiceOf(values, "priority", PRIORITY),
      dueOn: text(values, "due"),
      assignee: text(values, "assignee"),
      version: text(values, "version"),
      link: text(values, "link"),
      parentId: text(values, "parent"),
    }),
  }
}

class ItemsListCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets list",
      effect: "read",
      summary: "Liste les tickets d'un projet suivi, objectifs compris : clé, état, type, priorité, échéance, titre. Équipe HGDC seulement (GET /api/v1/org/tickets/boards/{projet}/items).",
      args: BOARD_ARG,
      options: {
        status: { type: "string", description: "n'en garde qu'un état : backlog, afaire, encours, revue ou fait" },
        type: { type: "string", description: "n'en garde qu'un type : tache, bug, idee ou objectif" },
        assignee: { type: "string", description: "n'en garde que les tickets confiés à ce nom (casse libre)" },
      },
      examples: ["basalte tickets list basalte --org hgdc", "basalte tickets list basalte --status encours --assignee claude --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const status = choiceOf(values, "status", STATUS)
    const type = choiceOf(values, "type", TYPE)
    const assignee = stringOf(values.assignee)?.toLowerCase()
    const answer = /** @type {{ items: Item[] }} */ (
      await this.http(ctx, values)(pathOf("/boards", this.need(values, "projet"), "/items"), { query: { status } })
    )
    // L'API ne filtre que par état : le type et la personne se filtrent ici.
    const items = answer.items.filter((item) => (type === undefined || item.type === type) && (assignee === undefined || item.assignee?.toLowerCase() === assignee))
    const rows = items.map((item) => [
      item.key,
      STATUS[item.status] ?? item.status,
      TYPE[item.type] ?? item.type,
      PRIORITY[item.priority] ?? item.priority,
      item.dueOn ?? "",
      item.assignee ?? "",
      item.title,
    ])
    if (ctx.output.json) ctx.output.result({ items })
    else ctx.output.list({ data: rows }, rows, "")
    return 0
  }
}

class ItemsGetCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets get",
      effect: "read",
      summary: "Montre un ticket : état, type, priorité, échéance, personne, étapes, détail et compte rendu. Équipe HGDC seulement (GET /api/v1/org/tickets/items/{ticket}).",
      args: KEY_ARG,
      examples: ["basalte tickets get BAS-12", "basalte tickets get BAS-12 --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const item = /** @type {Item} */ (await this.http(ctx, values)(pathOf("/items", this.need(values, "ticket"))))
    const more = [
      ...item.steps.map((step, index) => `${index + 1}. [${step.done ? "x" : " "}] ${step.label}`),
      ...(item.detail ? [...(item.steps.length ? [""] : []), item.detail] : []),
      ...(item.report ? ["", "Compte rendu :", item.report] : []),
    ]
    ctx.output.fields(
      item,
      [
        ["Clé", item.key],
        ["Identifiant", item.id],
        ["Titre", item.title],
        ["Type", TYPE[item.type] ?? item.type],
        ["État", STATUS[item.status] ?? item.status],
        ["Priorité", PRIORITY[item.priority] ?? item.priority],
        ["Échéance", item.dueOn],
        ["Confié à", item.assignee],
        ["Version", item.version],
        ["Lien", item.link],
        ["Objectif", item.parentId],
        ["Créé le", zurichDay(item.createdAt)],
        ["Fait le", zurichDay(item.doneAt)],
      ],
      more,
    )
    return 0
  }
}

class ItemsCreateCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets create",
      summary: "Crée un ticket dans un projet suivi et écrit sa clé (BAS-12). Équipe HGDC seulement (POST /api/v1/org/tickets/boards/{projet}/items).",
      args: BOARD_ARG,
      options: {
        title: { type: "string", description: "titre du ticket (obligatoire)" },
        ...ITEM_OPTIONS,
        step: { type: "string", multiple: true, description: "étape à cocher, dans l'ordre ; répétable" },
        number: { type: "string", description: "numéro d'origine d'un ticket repris d'ailleurs ; refusé s'il est déjà pris" },
      },
      examples: [
        "basalte tickets create basalte --title \"Corriger l'export CSV\" --type bug --priority haute",
        "basalte tickets create basalte --title \"Page tarifs\" --assignee claude --step \"Maquette\" --step \"Contenu\"",
      ],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const body = {
      ...itemBody(ctx, values, false),
      ...defined({ steps: allOf(values, "step")?.map((label) => ({ label, done: false })), number: intOf(values, "number") }),
    }
    if (body.title === undefined) throw usageError("Option manquante : --title.", `Lance \`basalte ${this.name} --help\`.`)
    const created = /** @type {{ key: string }} */ (await this.http(ctx, values)(pathOf("/boards", this.need(values, "projet"), "/items"), { method: "POST", json: body }))
    ctx.output.result(created, created.key)
    return 0
  }
}

class ItemsUpdateCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets update",
      summary: "Change un ticket ; une option absente garde sa valeur, un texte vide (\"\") vide le champ. Équipe HGDC seulement (PATCH /api/v1/org/tickets/items/{ticket}).",
      args: KEY_ARG,
      options: {
        title: { type: "string", description: "titre" },
        ...ITEM_OPTIONS,
        report: { type: "string", description: "compte rendu : ce qui est fait, vérifié, pas vérifié, ce qui reste" },
        step: { type: "string", multiple: true, description: "étape ajoutée à la fin ; répétable" },
        "done-step": { type: "string", multiple: true, description: "coche l'étape de ce numéro (1 pour la première) ; répétable" },
      },
      examples: [
        "basalte tickets update BAS-12 --status encours --assignee claude",
        "basalte tickets update BAS-12 --done-step 1 --done-step 2",
        "basalte tickets update BAS-12 --due \"\"",
      ],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const key = this.need(values, "ticket")
    const http = this.http(ctx, values)
    const body = /** @type {Record<string, unknown>} */ ({ ...itemBody(ctx, values, true), ...defined({ report: clearable(values, "report") }) })
    const added = allOf(values, "step")
    const checked = allOf(values, "done-step")?.map((raw) => {
      const index = Number(raw)
      if (!Number.isInteger(index) || index < 1) throw usageError(`--done-step attend un numéro d'étape, 1 pour la première (reçu : ${raw}).`)
      return index
    })
    if (!added && !checked) this.changes(body)
    // Les étapes s'envoient en entier : la CLI lit celles du ticket, coche et ajoute, puis renvoie la liste.
    if (added || checked) {
      const { steps } = /** @type {Item} */ (await http(pathOf("/items", key)))
      for (const index of checked ?? []) {
        const step = steps[index - 1]
        if (!step) throw usageError(`Le ticket ${key} n'a pas d'étape ${index} (il en a ${steps.length}).`)
        step.done = true
      }
      body.steps = [...steps, ...(added ?? []).map((label) => ({ label, done: false }))]
    }
    await http(pathOf("/items", key), { method: "PATCH", json: body })
    ctx.output.done({ key, updated: true }, `Ticket ${key} modifié.`)
    return 0
  }
}

class ItemsDoneCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets done",
      summary: "Clôt un ticket : état fait et compte rendu. Équipe HGDC seulement (PATCH /api/v1/org/tickets/items/{ticket}).",
      args: KEY_ARG,
      options: { report: { type: "string", description: "compte rendu (obligatoire) : ce qui est fait, vérifié, pas vérifié, ce qui reste" } },
      examples: ["basalte tickets done BAS-12 --report \"Export corrigé et testé. Reste : la doc.\""],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const key = this.need(values, "ticket")
    const report = this.need(values, "report")
    await this.http(ctx, values)(pathOf("/items", key), { method: "PATCH", json: { status: "fait", report } })
    ctx.output.done({ key, status: "fait" }, `Ticket ${key} fait.`)
    return 0
  }
}

class ItemsDeleteCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets delete",
      effect: "destructive",
      summary: "Supprime un ticket ; ses heures restent, sans ticket, et les tickets d'un objectif supprimé restent, sans objectif. Équipe HGDC seulement (DELETE /api/v1/org/tickets/items/{ticket}).",
      args: KEY_ARG,
      options: { yes: YES },
      examples: ["basalte tickets delete BAS-12 --yes"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const key = this.need(values, "ticket")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Supprimer le ticket ${key} ? C'est sans retour.`, this.name)
    await http(pathOf("/items", key), { method: "DELETE" })
    ctx.output.done({ key, deleted: true }, `Ticket ${key} supprimé.`)
    return 0
  }
}

/** Les commandes des tickets, dans l'ordre de l'aide. */
export const ticketsItems = () => [
  new ItemsListCommand(),
  new ItemsGetCommand(),
  new ItemsCreateCommand(),
  new ItemsUpdateCommand(),
  new ItemsDoneCommand(),
  new ItemsDeleteCommand(),
]
