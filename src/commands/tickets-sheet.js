// Fiche d'un projet suivi, réservée à l'équipe HGDC (voir `tickets.js`) : `/api/v1/org/tickets/boards/{projet}/sheet`.
// Les images se déposent dans la console ; ici, leurs adresses se lisent.

import { stringOf } from "../command.js"
import { bodyFromFile, clearable, defined, FROM_FILE, intOf, switchOf } from "../options.js"
import { BOARD_ARG, pathOf, TicketsCommand } from "./tickets.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/** @typedef {Record<string, string | null> & { year: number | null, citable: boolean, images: { name: string, url: string }[] }} Sheet */

/** Les rubriques, dans l'ordre de la console : option et champ de l'API, puis titre. */
const SECTIONS = /** @type {[string, string][]} */ ([
  ["pitch", "En une phrase"],
  ["start", "Le point de départ"],
  ["work", "Ce qu'on a fait"],
  ["effort", "Ce que ça a demandé"],
  ["result", "Ce que ça change"],
  ["advice", "Ce qu'on recommande"],
  ["angles", "Idées de posts"],
  ["published", "Déjà publié"],
  ["where", "Où trouver quoi"],
])

class SheetGetCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets sheet get",
      effect: "read",
      summary: "Montre la fiche d'un projet suivi en Markdown : son histoire, ses repères, ses images. Équipe HGDC seulement (GET /api/v1/org/tickets/boards/{projet}/sheet).",
      args: BOARD_ARG,
      examples: ["basalte tickets sheet get basalte", "basalte tickets sheet get basalte --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const slug = this.need(values, "projet")
    const sheet = /** @type {Sheet} */ (await this.http(ctx, values)(pathOf("/boards", slug, "/sheet")))
    const facts = [
      ...(sheet.year === null ? [] : [`Année : ${sheet.year}`]),
      sheet.citable ? "Le client peut être nommé." : "Ne pas nommer le client en public.",
    ]
    const sections = SECTIONS.flatMap(([key, title]) => (sheet[key] ? [`## ${title}\n\n${sheet[key]}`] : []))
    const images = sheet.images.map(({ name, url }) => `- ${name} : ${url}`)
    ctx.output.result(sheet, [`# ${slug}`, facts.join("\n"), ...sections, ...(images.length ? [`## Images\n\n${images.join("\n")}`] : [])].join("\n\n"))
    return 0
  }
}

class SheetUpdateCommand extends TicketsCommand {
  constructor() {
    super({
      name: "tickets sheet update",
      summary: "Écrit la fiche d'un projet suivi ; une rubrique absente garde son texte, un texte vide (\"\") la vide. Équipe HGDC seulement (PATCH /api/v1/org/tickets/boards/{projet}/sheet).",
      args: BOARD_ARG,
      options: {
        ...Object.fromEntries(SECTIONS.map(([key, title]) => [key, { type: /** @type {const} */ ("string"), description: `rubrique « ${title} »` }])),
        year: { type: "string", description: "année du projet, comme 2026" },
        citable: { type: "boolean", description: "le client peut être nommé en public" },
        "not-citable": { type: "boolean", description: "ne pas nommer le client en public" },
        "from-file": FROM_FILE,
      },
      examples: ["basalte tickets sheet update kfi --pitch \"Le site du groupe, en quatre langues.\" --year 2026 --citable", "basalte tickets sheet update kfi --from-file fiche.json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const slug = this.need(values, "projet")
    const body = this.changes({
      ...bodyFromFile(ctx.cwd, values),
      ...defined({
        ...Object.fromEntries(SECTIONS.map(([key]) => [key, clearable(values, key)])),
        year: stringOf(values.year) === "" ? null : intOf(values, "year"),
        citable: switchOf(values, "citable", "not-citable"),
      }),
    })
    await this.http(ctx, values)(pathOf("/boards", slug, "/sheet"), { method: "PATCH", json: body })
    ctx.output.done({ board: slug, updated: true }, `Fiche de ${slug} enregistrée.`)
    return 0
  }
}

/** La fiche d'un projet suivi, dans l'ordre de l'aide. */
export const ticketsSheet = () => [new SheetGetCommand(), new SheetUpdateCommand()]
