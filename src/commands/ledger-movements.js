// Livre comptable, suite : relevés, mouvements à trier, règles de tri et biens amortis (`/api/v1/org/ledger/…`, routes
// `staff` de `convex/ledger/api.ts` du module `id`, ADR 0033 de basalte). Le relevé part en base64 dans le corps : le
// serveur le lit et vérifie ses soldes, la CLI n'en lit rien.

import { readFileSync, statSync } from "node:fs"
import { basename, resolve } from "node:path"

import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { chf } from "../format.js"
import { choiceOf } from "./tickets.js"
import { accountOf, centsOf, LedgerCommand } from "./ledger.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/**
 * @typedef {{ id: string, source: string, date: string, amountCents: number, label: string, counterparty: string | null,
 *   reference: string | null, status: string, proposal: { account: string, privatePercent: number, invoice: string | null,
 *   sure: boolean } | null }} Movement
 */

/** Taille d'un relevé, celle que le serveur accepte. */
const MAX_STATEMENT_BYTES = 5 * 1024 * 1024
const SOURCE = /** @type {Record<string, string>} */ ({ 1020: "banque de l'entreprise", 2850: "compte ou carte privés" })
const STATUS = /** @type {Record<string, string>} */ ({ pending: "à trier", booked: "inscrits", ignored: "laissés de côté" })
const MOVEMENT_ARG = [{ name: "mouvement", description: "identifiant du mouvement (`basalte ledger movements`)" }]

/** La part privée, en pour cent entier. @param {Values} values */
function percentOf(values) {
  const raw = stringOf(values.private) ?? "0"
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0 || value > 100) throw usageError(`--private attend un pour cent entier, de 0 à 100 (reçu : ${raw}).`)
  return value
}

class ImportCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger import",
      summary: "Importe un relevé (camt.053, MT940 ou CSV d'une carte UBS) ; ses soldes doivent tomber juste. Un mouvement déjà importé n'est pas repris. Équipe HGDC seulement (POST /api/v1/org/ledger/movements/import).",
      args: [{ name: "fichier", description: "chemin du relevé, 5 Mo au plus" }],
      options: { source: { type: "string", description: "1020 (banque de l'entreprise) ou 2850 (compte ou carte privés) ; obligatoire" } },
      examples: ["basalte ledger import releve-2026-03.xml --source 1020", "basalte ledger import carte.csv --source 2850"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const source = choiceOf(values, "source", SOURCE)
    if (source === undefined) throw usageError("Option manquante : --source.", `Lance \`basalte ${this.name} --help\`.`)
    const path = resolve(ctx.cwd, this.need(values, "fichier"))
    let size
    try {
      size = statSync(path).size
    } catch {
      throw usageError(`Fichier illisible : ${path}.`)
    }
    if (size > MAX_STATEMENT_BYTES) throw usageError("Le relevé dépasse 5 Mo : découpe-le.")
    const bytes = readFileSync(path)
    const body = { source, fileName: basename(path), content: bytes.toString("base64") }
    const answer = /** @type {{ added: number, skipped: number }} */ (await this.http(ctx, values)("/movements/import", { method: "POST", json: body }))
    ctx.output.result(answer, `${answer.added} mouvements ajoutés, ${answer.skipped} déjà connus.`)
    return 0
  }
}

class MovementsCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger movements",
      effect: "read",
      summary: "Liste les mouvements d'un état, avec ce que règles et factures proposent pour ceux à trier. Équipe HGDC seulement (GET /api/v1/org/ledger/movements).",
      options: { status: { type: "string", description: "pending (défaut), booked ou ignored" } },
      examples: ["basalte ledger movements", "basalte ledger movements --status booked --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const status = choiceOf(values, "status", STATUS) ?? "pending"
    const answer = /** @type {{ movements: Movement[] }} */ (await this.http(ctx, values)("/movements", { query: { status } }))
    const rows = answer.movements.map((m) => [
      m.id,
      m.date,
      m.source,
      chf(m.amountCents),
      m.label,
      m.proposal
        ? `→ ${m.proposal.account}${m.proposal.privatePercent ? ` (${m.proposal.privatePercent} % privé)` : ""}${m.proposal.invoice ? ` ${m.proposal.invoice}` : ""}${m.proposal.sure ? "" : " ?"}`
        : "",
    ])
    if (ctx.output.json) ctx.output.result(answer)
    else ctx.output.list({ data: rows }, rows, "")
    return 0
  }
}

class BookCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger book",
      summary: "Inscrit un mouvement sur un compte, avec sa part privée ; avec --invoice, la facture passe à « payée ». Équipe HGDC seulement (POST /api/v1/org/ledger/movements/{mouvement}/book).",
      args: MOVEMENT_ARG,
      options: {
        account: { type: "string", description: "compte de contrepartie, comme 6570 (obligatoire)" },
        private: { type: "string", description: "part privée en pour cent (défaut : 0)" },
        invoice: { type: "string", description: "numéro de la facture que l'encaissement paie, comme hgdc-2026-015" },
      },
      examples: ["basalte ledger book k57abc --account 6510 --private 30", "basalte ledger book k57def --account 3400 --invoice hgdc-2026-015"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "mouvement")
    const body = { account: accountOf(values, "account", this), privatePercent: percentOf(values), ...(stringOf(values.invoice) ? { invoice: stringOf(values.invoice) } : {}) }
    const answer = /** @type {{ pieces: number[] }} */ (await this.http(ctx, values)(`/movements/${encodeURIComponent(id)}/book`, { method: "POST", json: body }))
    ctx.output.result(answer, `Inscrit : pièce${answer.pieces.length > 1 ? "s" : ""} ${answer.pieces.join(", ")}.`)
    return 0
  }
}

/** `ignore` et `restore` : un mouvement laissé de côté (dépense privée sans lien avec l'entreprise), ou repris. */
class SetAsideCommand extends LedgerCommand {
  /** @param {"ignore" | "restore"} verb */
  constructor(verb) {
    super({
      name: `ledger ${verb}`,
      summary:
        verb === "ignore"
          ? "Laisse de côté un mouvement à trier : il n'entre pas au livre (dépense privée, virement entre ses comptes). Équipe HGDC seulement (POST /api/v1/org/ledger/movements/{mouvement}/ignore)."
          : "Remet à trier un mouvement laissé de côté. Équipe HGDC seulement (POST /api/v1/org/ledger/movements/{mouvement}/restore).",
      args: MOVEMENT_ARG,
      examples: [`basalte ledger ${verb} k57abc`],
    })
    this.verb = verb
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "mouvement")
    await this.http(ctx, values)(`/movements/${encodeURIComponent(id)}/${this.verb}`, { method: "POST" })
    ctx.output.done({ id, status: this.verb === "ignore" ? "ignored" : "pending" }, this.verb === "ignore" ? "Mouvement laissé de côté." : "Mouvement remis à trier.")
    return 0
  }
}

class AutoCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger auto",
      summary: "Inscrit ce qui ne demande pas d'avis : un encaissement apparié à sa facture par sa référence et son montant, ou un mouvement qu'une règle classe. Le reste attend. Équipe HGDC seulement (POST /api/v1/org/ledger/movements/auto).",
      examples: ["basalte ledger auto"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ booked: number, left: number }} */ (await this.http(ctx, values)("/movements/auto", { method: "POST" }))
    ctx.output.result(answer, `${answer.booked} mouvements inscrits, ${answer.left} à trier.`)
    return 0
  }
}

class RulesListCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger rules list",
      effect: "read",
      summary: "Liste les règles de tri : mot cherché dans le libellé, compte, part privée. Équipe HGDC seulement (GET /api/v1/org/ledger/rules).",
      examples: ["basalte ledger rules list"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ rules: { id: string, pattern: string, account: string, privatePercent: number }[] }} */ (await this.http(ctx, values)("/rules"))
    const rows = answer.rules.map((r) => [r.id, r.pattern, r.account, `${r.privatePercent} % privé`])
    if (ctx.output.json) ctx.output.result(answer)
    else ctx.output.list({ data: rows }, rows, "")
    return 0
  }
}

class RulesAddCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger rules add",
      summary: "Ajoute une règle de tri : un mouvement dont le libellé contient ce mot va sur ce compte. Équipe HGDC seulement (POST /api/v1/org/ledger/rules).",
      options: {
        pattern: { type: "string", description: "mot cherché dans le libellé ou la contrepartie, casse libre (obligatoire)" },
        account: { type: "string", description: "compte, comme 6510 (obligatoire)" },
        private: { type: "string", description: "part privée en pour cent (défaut : 0)" },
      },
      examples: ['basalte ledger rules add --pattern swisscom --account 6510 --private 30'],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const body = { pattern: this.need(values, "pattern"), account: accountOf(values, "account", this), privatePercent: percentOf(values) }
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)("/rules", { method: "POST", json: body }))
    ctx.output.result(created, created.id)
    return 0
  }
}

class RulesRemoveCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger rules remove",
      summary: "Retire une règle de tri ; les écritures déjà inscrites restent. Équipe HGDC seulement (DELETE /api/v1/org/ledger/rules/{règle}).",
      args: [{ name: "règle", description: "identifiant de la règle (`basalte ledger rules list`)" }],
      examples: ["basalte ledger rules remove k97xyz"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "règle")
    await this.http(ctx, values)(`/rules/${encodeURIComponent(id)}`, { method: "DELETE" })
    ctx.output.done({ id, removed: true }, "Règle retirée.")
    return 0
  }
}

class AssetsAddCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger assets add",
      summary: "Inscrit un bien au registre des biens amortis ; il s'amortit à chaque clôture (informatique et véhicules 40 %, mobilier 25 %, sur la valeur restante). L'achat lui-même s'inscrit par son mouvement. Équipe HGDC seulement (POST /api/v1/org/ledger/assets).",
      options: {
        account: { type: "string", description: "1510 (mobilier), 1520 (informatique) ou 1530 (véhicules) ; obligatoire" },
        label: { type: "string", description: "le bien, comme « MacBook Pro » (obligatoire)" },
        cost: { type: "string", description: "prix d'achat en francs (obligatoire)" },
        date: { type: "string", description: "jour d'achat AAAA-MM-JJ (obligatoire)" },
      },
      examples: ['basalte ledger assets add --account 1520 --label "MacBook Pro" --cost 2499 --date 2026-04-01'],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const body = {
      account: accountOf(values, "account", this),
      label: this.need(values, "label"),
      costCents: centsOf(this.need(values, "cost"), "--cost"),
      boughtOn: this.need(values, "date"),
    }
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)("/assets", { method: "POST", json: body }))
    ctx.output.result(created, created.id)
    return 0
  }
}

/** Les commandes des relevés et du tri, dans l'ordre de l'aide. */
export const ledgerMovements = () => [
  new ImportCommand(),
  new MovementsCommand(),
  new BookCommand(),
  new AutoCommand(),
  new SetAsideCommand("ignore"),
  new SetAsideCommand("restore"),
  new RulesListCommand(),
  new RulesAddCommand(),
  new RulesRemoveCommand(),
  new AssetsAddCommand(),
]
