// Rapports de Statistiques : tableau de bord, visiteurs en ce moment et export CSV d'un site
// (`/api/v1/analytics/sites/{id}/report`, `/realtime`, `/export.csv` ; fonctions : `convex/analytics/keyReports.ts` du
// module `id`). Le tableau de bord garde la forme de la console (`Dashboard` de `shared/analytics/schemas.ts`, en
// camelCase) ; sa vue arrive dans l'adresse, aux noms de la console (`periode`, `du`, `au`, `comparer`, `page`,
// `source`, `pays`, `appareil`).

import { ApiCommand } from "../api-command.js"
import { stringOf } from "../command.js"
import { downloadOptions, downloadTarget, saveDownload } from "../download.js"
import { usageError } from "../errors.js"
import { durationOf, grouped, percentOf } from "../format.js"
import { intOf } from "../options.js"
import { align } from "../output.js"
import { seconds } from "../wait.js"
import { SITE_ID, sitePath } from "./analytics.js"

/**
 * @typedef {"visitors" | "visits" | "pageviews" | "bounceRate" | "visitDuration"} Metric
 * @typedef {{ key: string, label: string, value: number, share: number }} Row
 * @typedef {{ percent: number | null, direction: "up" | "down" | "flat", favorable: boolean }} Delta
 * @typedef {{ site: { name: string, domain: string }, period: { label: string, from: string, to: string, unit: string },
 *   summary: Record<Metric, number>, previous: Record<Metric, number> | null, deltas: Record<Metric, Delta> | null,
 *   breakdowns: Record<string, Row[]>, goals: { name: string, visitors: number, occurrences: number, rate: number }[],
 *   active: number, generatedAt: number }} Dashboard
 */

const PERIODS = ["aujourdhui", "hier", "7j", "30j", "mois", "mois-dernier", "12m"]

/** La période et les filtres, aux noms des options de la CLI ; ceux de l'API dans `viewQuery`. */
const VIEW = /** @type {Record<string, import("../command.js").OptionSpec>} */ ({
  period: { type: "string", description: `période : ${PERIODS.join(", ")} (défaut : 30j)` },
  from: { type: "string", description: "début d'une période libre, AAAA-MM-JJ (avec --to)" },
  to: { type: "string", description: "fin d'une période libre, AAAA-MM-JJ (avec --from)" },
  page: { type: "string", description: "filtre : un chemin, par exemple /contact" },
  source: { type: "string", description: "filtre : une source, par exemple google.com" },
  country: { type: "string", description: "filtre : un pays, code ISO (CH)" },
  device: { type: "string", description: "filtre : un appareil (desktop, mobile, tablet)" },
})

/**
 * La vue dans l'adresse ; une période inconnue ou une date mal écrite : erreur d'usage, avant l'appel.
 * @param {import("../command.js").Values} values
 */
function viewQuery(values) {
  const period = stringOf(values.period)
  if (period !== undefined && !PERIODS.includes(period)) throw usageError(`Période inconnue : ${period}.`, `Donne --period ${PERIODS.join(", ")}.`)
  for (const name of ["from", "to"]) {
    const day = stringOf(values[name])
    if (day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw usageError(`--${name} attend une date AAAA-MM-JJ (reçu : ${day}).`)
  }
  if (Boolean(values.from) !== Boolean(values.to)) throw usageError("Une période libre demande --from et --to.")
  return {
    periode: period,
    du: stringOf(values.from),
    au: stringOf(values.to),
    comparer: values.compare ? "true" : undefined,
    page: stringOf(values.page),
    source: stringOf(values.source),
    pays: stringOf(values.country),
    appareil: stringOf(values.device),
  }
}

/** Les métriques du résumé, dans l'ordre de la console, et leur mise en forme. */
const METRICS = /** @type {[Metric, string, (value: number) => string][]} */ ([
  ["visitors", "Visiteurs", (v) => grouped(v)],
  ["visits", "Visites", (v) => grouped(v)],
  ["pageviews", "Pages vues", (v) => grouped(v)],
  ["bounceRate", "Rebond", (v) => `${v.toFixed(1)} %`],
  ["visitDuration", "Durée de visite", durationOf],
])

/** Les classements montrés, avec leur titre. */
const TABLES = /** @type {[string, string][]} */ ([
  ["pages", "Pages"],
  ["sources", "Sources"],
  ["countries", "Pays"],
])

/** L'écart à la période précédente : `+12 %`, `-4 %`, `=`, ou `nouveau` sans base. @param {Delta} delta */
const deltaOf = (delta) =>
  delta.direction === "flat" ? "=" : delta.percent === null ? "nouveau" : `${delta.percent > 0 ? "+" : ""}${delta.percent} %`

/**
 * Le tableau de bord en texte : en-tête, résumé (avec la période précédente et l'écart si `--compare`), puis les
 * premières lignes des pages, sources et pays, et les objectifs s'il y en a.
 * @param {Dashboard} d
 * @param {number} top
 */
export function reportText(d, top) {
  const lines = [`${d.site.name} (${d.site.domain}) : ${d.period.label}, du ${d.period.from} au ${d.period.to}`, ""]
  const summary = METRICS.map(([key, label, show]) => {
    const row = [label, show(d.summary[key])]
    if (d.previous && d.deltas) row.push(show(d.previous[key]), deltaOf(d.deltas[key]))
    return row
  })
  if (d.previous) summary.unshift(["", "Période", "Précédente", "Écart"])
  lines.push(...align([...summary, ["Visiteurs en ce moment", grouped(d.active)]]))
  for (const [key, title] of TABLES) {
    const rows = (d.breakdowns[key] ?? []).slice(0, top)
    if (!rows.length) continue
    lines.push("", ...align([[title, "Visiteurs", "Part"], ...rows.map((r) => [r.label, grouped(r.value), percentOf(r.share)])]))
  }
  if (d.goals.length) lines.push("", ...align([["Objectifs", "Visiteurs", "Conversion"], ...d.goals.map((g) => [g.name, grouped(g.visitors), `${g.rate} %`])]))
  return lines.join("\n")
}

export class ReportCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics report",
      effect: "read",
      summary: "Résume le tableau de bord d'un site : visiteurs, pages vues, rebond, durée, pages, sources, pays (GET /api/v1/analytics/sites/{id}/report).",
      args: SITE_ID,
      options: {
        ...VIEW,
        compare: { type: "boolean", description: "compare à la période précédente" },
        top: { type: "string", description: "lignes par classement (défaut : 5)" },
      },
      examples: ["basalte analytics report <site>", "basalte analytics report <site> --period 7j --compare", "basalte analytics report <site> --from 2026-11-01 --to 2026-11-30 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const query = viewQuery(values)
    const top = intOf(values, "top") ?? 5
    if (top < 1) throw usageError(`--top attend un nombre positif (reçu : ${top}).`)
    const report = /** @type {Dashboard} */ (await this.http(ctx, values)(`${sitePath(id)}/report`, { query }))
    ctx.output.result(report, reportText(report, top))
    return 0
  }
}

/** Le rythme le plus court de `--watch` : la limite du serveur est de 240 lectures par minute et par site. */
const MIN_WATCH_S = 15

export class RealtimeCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics realtime",
      effect: "read",
      summary: "Dit combien de visiteurs sont sur le site en ce moment, sur les cinq dernières minutes (GET /api/v1/analytics/sites/{id}/realtime).",
      args: SITE_ID,
      options: {
        watch: { type: "boolean", description: "relit dans un terminal jusqu'à Ctrl+C", mcp: false },
        interval: { type: "string", description: `avec --watch : secondes entre deux lectures, ${MIN_WATCH_S} au moins (défaut : ${MIN_WATCH_S})`, mcp: false },
      },
      examples: ["basalte analytics realtime <site>", "basalte analytics realtime <site> --watch --interval 30"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const every = seconds(values.interval, MIN_WATCH_S, "interval")
    if (every < MIN_WATCH_S) throw usageError(`--interval vaut ${MIN_WATCH_S} s au moins (reçu : ${every}).`)
    if (values.watch && (ctx.output.json || !ctx.output.stdout.isTTY))
      throw usageError("--watch ne sert que dans un terminal, sans --json.", "Relance sans --watch pour une seule lecture.")
    const http = this.http(ctx, values)
    const read = async () => /** @type {{ active: number, at: string }} */ (await http(`${sitePath(id)}/realtime`))
    const line = (/** @type {{ active: number, at: string }} */ now) =>
      `${grouped(now.active)} visiteur${now.active > 1 ? "s" : ""} en ce moment (${new Date(now.at).toLocaleTimeString("fr-CH", { timeZone: "Europe/Zurich" })})`
    const first = await read()
    ctx.output.result(first, line(first))
    if (!values.watch) return 0
    ctx.output.info(`Relecture toutes les ${every} s ; Ctrl+C pour arrêter.`)
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, every * 1000))
      ctx.output.result({}, line(await read()))
    }
  }
}

export class ExportCommand extends ApiCommand {
  constructor() {
    super("analytics", {
      name: "analytics export",
      effect: "read",
      summary: "Exporte le tableau de bord d'un site en CSV, tel quel, sur stdout ou dans un fichier (GET /api/v1/analytics/sites/{id}/export.csv).",
      args: SITE_ID,
      options: { ...VIEW, ...downloadOptions("stdout") },
      examples: ["basalte analytics export <site> > visites.csv", "basalte analytics export <site> --period 12m -o annee.csv"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const query = viewQuery(values)
    const target = downloadTarget(ctx, values, { binary: false, stdoutByDefault: true })
    const response = /** @type {Response} */ (await this.http(ctx, values)(`${sitePath(id)}/export.csv`, { query, raw: true }))
    await saveDownload(ctx, values, target, response, "statistiques.csv")
    return 0
  }
}
