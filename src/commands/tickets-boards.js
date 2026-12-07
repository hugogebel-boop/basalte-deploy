// Projets suivis et heures de Tickets, réservés à l'équipe HGDC (voir `tickets.js`) : `/api/v1/org/tickets/boards…`
// et `/api/v1/org/tickets/time/…`. Montants en centimes et dates `AAAA-MM-JJ`, comme la console.

import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { chf, zurichDay } from "../format.js"
import { allOf, bodyFromFile, clearable, defined, FROM_FILE, intOf } from "../options.js"
import { confirm, YES } from "../stdin.js"
import { BOARD_ARG, choiceOf, pathOf, TicketsCommand } from "./tickets.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/** @typedef {import("../command.js").OptionSpec} OptionSpec */
/**
 * @typedef {{ id: string, slug: string, name: string, key: string, group: string, state: string, hue: number,
 *   description: string | null, folder: string | null, hourlyRateCents: number | null,
 *   links: { label: string, url: string }[], client: { id: string, name: string } | null, open: number }} Board
 * @typedef {{ id: string, date: string, minutes: number, item: { key: string, title: string } | null,
 *   note: string | null, billable: boolean }} Entry
 */

const GROUP = /** @type {Record<string, string>} */ ({ client: "client", interne: "interne", produit: "produit" })
const STATE = /** @type {Record<string, string>} */ ({ actif: "actif", pause: "en pause", archive: "archivé" })

/** Teinte d'un projet créé sans --hue : la première couleur de la console (violet). */
const DEFAULT_HUE = 296

/** « 1 h 30 », « 45 min », « 2 h », comme la console. @param {number} minutes */
function minutesText(minutes) {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} min`
  return rest === 0 ? `${hours} h` : `${hours} h ${String(rest).padStart(2, "0")}`
}

/**
 * Une durée saisie comme dans la console : « 1h30 », « 1:30 », « 1.5 » ou « 1,5 » (heures), « 90m » ou « 90min »
 * (minutes), « 2 » (heures). `null` si ce n'est pas une durée, ou hors d'une minute à 24 heures.
 * @param {string} text
 */
export function parseDuration(text) {
  const value = text.trim().toLowerCase().replace(/\s+/g, "")
  let minutes = null
  let match
  if ((match = /^(\d{1,2})(?:h|:)(\d{1,2})?$/.exec(value))) minutes = Number(match[1]) * 60 + Number(match[2] ?? 0)
  else if ((match = /^(\d{1,4})(?:m|min)$/.exec(value))) minutes = Number(match[1])
  else if ((match = /^(\d{1,2})(?:[.,](\d{1,2}))?$/.exec(value))) minutes = Math.round(Number(`${match[1]}.${match[2] ?? "0"}`) * 60)
  if (minutes === null || minutes < 1 || minutes > 24 * 60) return null
  return minutes
}

/** Le taux horaire en francs (`120`, `120.50`) en centimes ; `null` pour un texte vide (le retirer). @param {Values} values */
function rateOf(values) {
  const raw = clearable(values, "rate")
  if (raw === null || raw === undefined) return raw
  if (!/^\d+(\.\d{1,2})?$/.test(raw.trim())) throw usageError(`--rate : taux horaire en francs illisible (reçu : ${raw}). Exemple : 120 ou 120.50.`)
  return Math.round(Number(raw.trim()) * 100)
}

/** Les liens de `--link "libellé;https://…"`, ou `undefined` sans l'option. @param {Values} values */
function linksOf(values) {
  return allOf(values, "link")?.map((link) => {
    const at = link.indexOf(";")
    if (at < 1) throw usageError(`--link attend « libellé;https://… » (reçu : ${link}).`)
    return { label: link.slice(0, at).trim(), url: link.slice(at + 1).trim() }
  })
}

const BOARD_OPTIONS = /** @type {Record<string, OptionSpec>} */ ({
  name: { type: "string", description: "nom du projet" },
  key: { type: "string", description: "clé des tickets, deux à cinq lettres majuscules (BAS)" },
  group: { type: "string", description: "client, interne ou produit" },
  hue: { type: "string", description: "teinte de 0 à 360 (défaut à la création : 296, violet)" },
  description: { type: "string", description: "description" },
  folder: { type: "string", description: "dossier du code sur le poste" },
  rate: { type: "string", description: "taux horaire en CHF (120 ou 120.50)" },
  client: { type: "string", description: "identifiant de l'organisation du client dans Basalte (`basalte orgs`)" },
  link: { type: "string", multiple: true, description: "lien « libellé;https://… » ; répétable, remplace tous les liens" },
  "from-file": FROM_FILE,
})

/**
 * Le corps d'un projet : `--from-file`, complété par les options. `clear` : un texte vide vide le champ (modification).
 * @param {Context} ctx
 * @param {Values} values
 * @param {boolean} clear
 */
function boardBody(ctx, values, clear) {
  const text = clear ? clearable : (/** @type {Values} */ v, /** @type {string} */ name) => stringOf(v[name])
  const hue = intOf(values, "hue")
  if (hue !== undefined && (hue < 0 || hue > 360)) throw usageError(`--hue attend une teinte de 0 à 360 (reçu : ${hue}).`)
  return {
    ...bodyFromFile(ctx.cwd, values),
    ...defined({
      name: stringOf(values.name),
      key: stringOf(values.key),
      group: choiceOf(values, "group", GROUP),
      hue,
      description: text(values, "description"),
      folder: text(values, "folder"),
      hourlyRateCents: rateOf(values),
      clientOrganizationId: text(values, "client"),
      links: linksOf(values),
    }),
  }
}

class BoardsListCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets projects list",
      effect: "read",
      summary: "Liste les projets suivis : slug, clé, nom, groupe, état, tickets ouverts. Équipe HGDC seulement (GET /api/v1/org/tickets/boards).",
      examples: ["basalte tickets projects list --org hgdc", "basalte tickets projects list --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ boards: Board[] }} */ (await this.http(ctx, values)("/boards"))
    const rows = answer.boards.map((b) => [b.slug, b.key, b.name, GROUP[b.group] ?? b.group, STATE[b.state] ?? b.state, `${b.open} ouvert${b.open > 1 ? "s" : ""}`])
    if (ctx.output.json) ctx.output.result(answer)
    else ctx.output.list({ data: rows }, rows, "")
    return 0
  }
}

class BoardsGetCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets projects get",
      effect: "read",
      summary: "Montre un projet suivi : clé, groupe, état, client, taux horaire, tickets ouverts, liens. Équipe HGDC seulement (GET /api/v1/org/tickets/boards/{projet}).",
      args: BOARD_ARG,
      examples: ["basalte tickets projects get basalte", "basalte tickets projects get basalte --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const b = /** @type {Board} */ (await this.http(ctx, values)(pathOf("/boards", this.need(values, "projet"))))
    ctx.output.fields(
      b,
      [
        ["Slug", b.slug],
        ["Nom", b.name],
        ["Clé", b.key],
        ["Groupe", GROUP[b.group] ?? b.group],
        ["État", STATE[b.state] ?? b.state],
        ["Teinte", b.hue],
        ["Client", b.client ? `${b.client.name} (${b.client.id})` : null],
        ["Taux horaire", b.hourlyRateCents === null ? null : chf(b.hourlyRateCents)],
        ["Tickets ouverts", b.open],
        ["Dossier", b.folder],
        ["Description", b.description],
      ],
      b.links.map((link) => `${link.label} : ${link.url}`),
    )
    return 0
  }
}

class BoardsCreateCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets projects create",
      summary: "Crée un projet suivi et écrit son slug ; il naît actif. Équipe HGDC seulement (POST /api/v1/org/tickets/boards).",
      options: BOARD_OPTIONS,
      examples: [
        "basalte tickets projects create --org hgdc --name Basalte --key BAS --group produit",
        "basalte tickets projects create --name \"Site KFI\" --key KFI --group client --rate 120 --link \"Site;https://kfi.ch\"",
      ],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const body = /** @type {Record<string, unknown>} */ ({ hue: DEFAULT_HUE, ...boardBody(ctx, values, false) })
    for (const field of /** @type {const} */ (["name", "key", "group"]))
      if (body[field] === undefined) throw usageError(`Option manquante : --${field}.`, `Lance \`basalte ${this.name} --help\`.`)
    const created = /** @type {{ board: string }} */ (await this.http(ctx, values)("/boards", { method: "POST", json: body }))
    ctx.output.result(created, created.board)
    return 0
  }
}

class BoardsUpdateCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets projects update",
      summary: "Change un projet suivi ; une option absente garde sa valeur, un texte vide (\"\") vide le champ. Équipe HGDC seulement (PATCH /api/v1/org/tickets/boards/{projet}).",
      args: BOARD_ARG,
      options: { ...BOARD_OPTIONS, state: { type: "string", description: "actif, pause ou archive" } },
      examples: ["basalte tickets projects update basalte --state pause", "basalte tickets projects update kfi --rate 130 --client \"\""],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const slug = this.need(values, "projet")
    const body = this.changes({ ...boardBody(ctx, values, true), ...defined({ state: choiceOf(values, "state", STATE) }) })
    await this.http(ctx, values)(pathOf("/boards", slug), { method: "PATCH", json: body })
    ctx.output.done({ board: slug, updated: true }, `Projet ${slug} modifié.`)
    return 0
  }
}

class TimeListCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets time list",
      effect: "read",
      summary: "Liste les heures d'un projet suivi, les plus récentes d'abord : date, durée, ticket, facturable, note. Équipe HGDC seulement (GET /api/v1/org/tickets/boards/{projet}/time).",
      args: BOARD_ARG,
      examples: ["basalte tickets time list basalte", "basalte tickets time list basalte --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ entries: Entry[] }} */ (await this.http(ctx, values)(pathOf("/boards", this.need(values, "projet"), "/time")))
    const rows = answer.entries.map((e) => [e.id, e.date, minutesText(e.minutes), e.item?.key ?? "", e.billable ? "facturable" : "non facturable", e.note ?? ""])
    if (ctx.output.json) {
      ctx.output.result(answer)
      return 0
    }
    ctx.output.list({ data: rows }, rows, "")
    if (rows.length) ctx.output.info(`Total : ${minutesText(answer.entries.reduce((sum, e) => sum + e.minutes, 0))}`)
    return 0
  }
}

class TimeLogCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets time log",
      summary: "Saisit du temps sur un projet suivi, rattaché ou non à un ticket, et écrit l'identifiant de la saisie. Équipe HGDC seulement (POST /api/v1/org/tickets/boards/{projet}/time).",
      args: BOARD_ARG,
      options: {
        minutes: { type: "string", description: "durée en minutes" },
        duration: { type: "string", description: "durée comme dans la console : 1h30, 1:30, 1.5, 90m (à la place de --minutes)" },
        date: { type: "string", description: "jour AAAA-MM-JJ (défaut : aujourd'hui, à Zurich)" },
        ticket: { type: "string", description: "clé du ticket, comme BAS-12" },
        note: { type: "string", description: "note" },
        "no-billable": { type: "boolean", description: "temps non facturable (défaut : facturable)" },
      },
      examples: ["basalte tickets time log basalte --duration 1h30 --ticket BAS-12 --note \"Export CSV\"", "basalte tickets time log kfi --minutes 45 --date 2026-12-04 --no-billable"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const raw = stringOf(values.duration)
    if (raw !== undefined && values.minutes !== undefined) throw usageError("Donne --minutes ou --duration, pas les deux.")
    const minutes = raw === undefined ? intOf(values, "minutes") : parseDuration(raw)
    if (minutes === null) throw usageError(`--duration : durée illisible ou hors d'une minute à 24 heures (reçu : ${raw}). Exemple : 1h30, 1.5 ou 90m.`)
    if (minutes === undefined) throw usageError("Donne la durée : --minutes 90 ou --duration 1h30.", `Lance \`basalte ${this.name} --help\`.`)
    const body = defined({
      date: stringOf(values.date) ?? zurichDay(Date.now()),
      minutes,
      ticket: stringOf(values.ticket),
      note: stringOf(values.note),
      billable: values["no-billable"] ? false : undefined,
    })
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)(pathOf("/boards", this.need(values, "projet"), "/time"), { method: "POST", json: body }))
    ctx.output.result(created, created.id)
    return 0
  }
}

class TimeDeleteCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets time delete",
      effect: "destructive",
      summary: "Supprime une saisie de temps. Équipe HGDC seulement (DELETE /api/v1/org/tickets/time/{id}).",
      args: [{ name: "id", description: "identifiant de la saisie (`basalte tickets time list`)" }],
      options: { yes: YES },
      examples: ["basalte tickets time delete <id> --yes"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Supprimer la saisie ${id} ? C'est sans retour.`, this.name)
    await http(pathOf("/time", id), { method: "DELETE" })
    ctx.output.done({ id, deleted: true }, `Saisie ${id} supprimée.`)
    return 0
  }
}

/** Les projets suivis puis les heures, dans l'ordre de l'aide. */
export const ticketsBoards = () => [
  new BoardsListCommand(),
  new BoardsGetCommand(),
  new BoardsCreateCommand(),
  new BoardsUpdateCommand(),
  new TimeListCommand(),
  new TimeLogCommand(),
  new TimeDeleteCommand(),
]
