// Livre comptable, réservé à l'équipe HGDC : `/api/v1/org/ledger/…` (routes `staff` de `convex/ledger/api.ts` du module
// `id`, ADR 0030 et 0033 de basalte). Seul le jeton personnel d'un compte de l'équipe y passe ; l'organisation est
// celle de --org. Ici : plan comptable, exercices, journal et états. Relevés, mouvements, règles et biens :
// `ledger-movements.js`.

import { usageError } from "../errors.js"
import { chf } from "../format.js"
import { defined } from "../options.js"
import { confirm, YES } from "../stdin.js"
import { StaffWriteCommand } from "./billing-writes.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/**
 * @typedef {{ piece: number, date: string, debit: string, credit: string, amountCents: number, label: string,
 *   origin: string, reverses: number | null, reversedBy: number | null, hash: string,
 *   receipts: { id: string, name: string, size: number }[] }} Entry
 * @typedef {{ title: string, lines: { number: string, label: string, cents: number }[], totalCents: number }} Section
 */

/** Mère des commandes du livre : le jeton personnel de l'équipe HGDC, sous `/api/v1/org/ledger`. */
export class LedgerCommand extends StaffWriteCommand {
  /** @param {ConstructorParameters<typeof StaffWriteCommand>[0]} spec */
  constructor(spec) {
    super(spec, "/api/v1/org/ledger")
  }
}

export const YEAR_ARG = [{ name: "exercice", description: "année de l'exercice, comme 2026" }]

/** Un montant en francs (`1500`, `1500.50`) en centimes, ou une erreur d'usage. @param {string} raw @param {string} flag */
export function centsOf(raw, flag) {
  const value = raw.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw usageError(`${flag} : montant en francs illisible (reçu : ${raw}). Exemple : 1500 ou 1500.50.`)
  return Math.round(Number(value) * 100)
}

/** Un compte du plan : quatre chiffres. @param {Values} values @param {string} name @param {LedgerCommand} command */
export function accountOf(values, name, command) {
  const value = command.need(values, name)
  if (!/^\d{4}$/.test(value)) throw usageError(`--${name} attend un compte du plan, quatre chiffres (reçu : ${value}).`, "Lance `basalte ledger accounts`.")
  return value
}

class AccountsCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger accounts",
      effect: "read",
      summary: "Liste le plan comptable : numéro, nature, libellé, usage. Équipe HGDC seulement (GET /api/v1/org/ledger/accounts).",
      examples: ["basalte ledger accounts --org hgdc"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ accounts: { number: string, label: string, kind: string, use: string }[] }} */ (await this.http(ctx, values)("/accounts"))
    const rows = answer.accounts.map((a) => [a.number, a.kind, a.label, a.use])
    if (ctx.output.json) ctx.output.result(answer)
    else ctx.output.list({ data: rows }, rows, "")
    return 0
  }
}

class YearsListCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger years list",
      effect: "read",
      summary: "Liste les exercices : année, dates, état, nombre de pièces. Équipe HGDC seulement (GET /api/v1/org/ledger/years).",
      examples: ["basalte ledger years list --org hgdc"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ years: { year: string, start: string, end: string, closed: boolean, pieces: number }[] }} */ (await this.http(ctx, values)("/years"))
    const rows = answer.years.map((y) => [y.year, `${y.start} → ${y.end}`, y.closed ? "clos" : "ouvert", `${y.pieces} pièces`])
    if (ctx.output.json) ctx.output.result(answer)
    else ctx.output.list({ data: rows }, rows, "")
    return 0
  }
}

class YearsOpenCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger years open",
      summary: "Ouvre un exercice ; si le précédent est clos, ses soldes d'actifs et de dettes y sont reportés. Équipe HGDC seulement (POST /api/v1/org/ledger/years).",
      args: YEAR_ARG,
      options: {
        start: { type: "string", description: "premier jour AAAA-MM-JJ (défaut : 1er janvier)" },
        end: { type: "string", description: "dernier jour AAAA-MM-JJ (défaut : 31 décembre)" },
      },
      examples: ["basalte ledger years open 2026"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const year = this.need(values, "exercice")
    await this.http(ctx, values)("/years", { method: "POST", json: { year, ...defined({ start: values.start, end: values.end }) } })
    ctx.output.done({ year, opened: true }, `Exercice ${year} ouvert.`)
    return 0
  }
}

class YearsCloseCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger years close",
      effect: "destructive",
      summary: "Clôt un exercice : amortit les biens du registre, fige la chaîne, reporte les soldes sur l'exercice suivant s'il est ouvert. Refusé tant qu'un mouvement de l'exercice attend. Sans retour. Équipe HGDC seulement (POST /api/v1/org/ledger/years/{exercice}/close).",
      args: YEAR_ARG,
      options: { yes: YES },
      examples: ["basalte ledger years close 2026 --yes"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const year = this.need(values, "exercice")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Clore l'exercice ${year} ? Plus aucune écriture n'y entrera.`, this.name)
    await http(`/years/${encodeURIComponent(year)}/close`, { method: "POST" })
    ctx.output.done({ year, closed: true }, `Exercice ${year} clos.`)
    return 0
  }
}

class EntriesCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger entries",
      effect: "read",
      summary: "Le journal d'un exercice, pièce par pièce : date, débit, crédit, montant, libellé, extourne, justificatifs joints. Équipe HGDC seulement (GET /api/v1/org/ledger/years/{exercice}/entries).",
      args: YEAR_ARG,
      examples: ["basalte ledger entries 2026", "basalte ledger entries 2026 --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ entries: Entry[] }} */ (await this.http(ctx, values)(`/years/${encodeURIComponent(this.need(values, "exercice"))}/entries`))
    const rows = answer.entries.map((e) => [
      String(e.piece),
      e.date,
      `${e.debit} / ${e.credit}`,
      chf(e.amountCents),
      e.label,
      e.reverses ? `extourne de ${e.reverses}` : e.reversedBy ? `extournée par ${e.reversedBy}` : "",
      e.receipts?.length ? `${e.receipts.length} PDF` : "",
    ])
    if (ctx.output.json) ctx.output.result(answer)
    else ctx.output.list({ data: rows }, rows, "")
    return 0
  }
}

class PostCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger post",
      summary: "Inscrit une écriture : un compte au débit, un au crédit, un montant. Une écriture ne se modifie pas : elle s'extourne (`ledger reverse`). Équipe HGDC seulement (POST /api/v1/org/ledger/entries).",
      options: {
        date: { type: "string", description: "jour AAAA-MM-JJ (obligatoire)" },
        debit: { type: "string", description: "compte au débit (obligatoire)" },
        credit: { type: "string", description: "compte au crédit (obligatoire)" },
        amount: { type: "string", description: "montant en francs, comme 1500.50 (obligatoire)" },
        label: { type: "string", description: "libellé (obligatoire)" },
      },
      examples: ['basalte ledger post --date 2026-01-05 --debit 1020 --credit 2800 --amount 5000 --label "Apport initial"'],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const body = {
      date: this.need(values, "date"),
      debit: accountOf(values, "debit", this),
      credit: accountOf(values, "credit", this),
      amountCents: centsOf(this.need(values, "amount"), "--amount"),
      label: this.need(values, "label"),
    }
    const created = /** @type {{ piece: number }} */ (await this.http(ctx, values)("/entries", { method: "POST", json: body }))
    ctx.output.result(created, `Pièce ${created.piece} inscrite.`)
    return 0
  }
}

class ReverseCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger reverse",
      summary: "Extourne une pièce : l'écriture inverse, une seule fois. Un mouvement de relevé extourné revient à trier. Équipe HGDC seulement (POST /api/v1/org/ledger/years/{exercice}/entries/{pièce}/reverse).",
      args: [...YEAR_ARG, { name: "pièce", description: "numéro de la pièce à extourner" }],
      options: { date: { type: "string", description: "jour de l'extourne AAAA-MM-JJ (obligatoire)" } },
      examples: ["basalte ledger reverse 2026 12 --date 2026-03-31"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const year = encodeURIComponent(this.need(values, "exercice"))
    const piece = encodeURIComponent(this.need(values, "pièce"))
    const created = /** @type {{ piece: number }} */ (
      await this.http(ctx, values)(`/years/${year}/entries/${piece}/reverse`, { method: "POST", json: { date: this.need(values, "date") } })
    )
    ctx.output.result(created, `Pièce ${created.piece} : extourne de la pièce ${decodeURIComponent(piece)}.`)
    return 0
  }
}

/** Les lignes d'une section d'état. @param {Section} section */
const sectionLines = (section) => [
  `${section.title} : ${chf(section.totalCents)}`,
  ...section.lines.map((line) => `  ${line.number}  ${line.label}  ${chf(line.cents)}`),
]

class StatementsCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger statements",
      effect: "read",
      summary: "Les états d'un exercice : recettes et dépenses, fortune au dernier jour (factures à encaisser comprises), apports et prélèvements privés, contrôle de la chaîne. Équipe HGDC seulement (GET /api/v1/org/ledger/years/{exercice}/statements).",
      args: YEAR_ARG,
      examples: ["basalte ledger statements 2026", "basalte ledger statements 2026 --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const states = /**
     * @type {{ year: string, income: { revenue: Section, expense: Section, resultCents: number },
     *   wealth: { assets: Section, debts: Section, receivablesCents: number, netCents: number },
     *   private: { contributionsCents: number, withdrawalsCents: number }, brokenAt: number | null, pending: number }}
     */ (await this.http(ctx, values)(`/years/${encodeURIComponent(this.need(values, "exercice"))}/statements`))
    if (ctx.output.json) {
      ctx.output.result(states)
      return 0
    }
    const lines = [
      `Exercice ${states.year}`,
      "",
      ...sectionLines(states.income.revenue),
      ...sectionLines(states.income.expense),
      `Résultat : ${chf(states.income.resultCents)}`,
      "",
      ...sectionLines(states.wealth.assets),
      ...sectionLines(states.wealth.debts),
      `Factures à encaisser : ${chf(states.wealth.receivablesCents)}`,
      `Fortune nette : ${chf(states.wealth.netCents)}`,
      "",
      `Apports privés : ${chf(states.private.contributionsCents)}`,
      `Prélèvements privés : ${chf(states.private.withdrawalsCents)}`,
      "",
      states.brokenAt === null ? "Chaîne des pièces : intacte." : `Chaîne des pièces : cassée à la pièce ${states.brokenAt}.`,
      states.pending ? `${states.pending} mouvements attendent d'être triés : les états ne sont pas complets.` : "Aucun mouvement à trier.",
    ]
    ctx.output.result(states, lines.join("\n"))
    return 0
  }
}

/** Les commandes des exercices et du journal, dans l'ordre de l'aide. */
export const ledgerBook = () => [
  new AccountsCommand(),
  new YearsListCommand(),
  new YearsOpenCommand(),
  new YearsCloseCommand(),
  new EntriesCommand(),
  new PostCommand(),
  new ReverseCommand(),
  new StatementsCommand(),
]
