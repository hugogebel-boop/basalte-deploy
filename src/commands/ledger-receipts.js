// Justificatifs du livre comptable, réservés à l'équipe HGDC : un ou plusieurs PDF par pièce, à part du journal, qui
// reste en ajout seul. Un exercice clos ne prend ni ne perd plus de justificatif (`convex/ledger/receiptRows.ts` du
// module `id` de basalte).

import { readFileSync, statSync } from "node:fs"
import { basename, resolve } from "node:path"

import { downloadOptions, downloadTarget, saveDownload } from "../download.js"
import { usageError } from "../errors.js"
import { chf } from "../format.js"
import { confirm, YES } from "../stdin.js"
import { LedgerCommand, YEAR_ARG } from "./ledger.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/** @typedef {import("./ledger.js").Entry} Entry */

/** Un PDF de 10 Mio au plus, comme la console. */
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024

/** Une pièce attend un justificatif : un mouvement ou une écriture à la main, pas une extourne. @param {Entry} e */
export const needsReceipt = (e) => (e.origin === "bank" || e.origin === "manual") && e.reverses === null && e.reversedBy === null

const PIECE_ARG = { name: "pièce", description: "numéro de la pièce" }
const RECEIPT_ARG = [{ name: "id", description: "identifiant du justificatif (`basalte ledger receipts list`)" }]

class ReceiptsListCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger receipts list",
      effect: "read",
      summary:
        "Les justificatifs d'un exercice, pièce par pièce ; --missing ne garde que les pièces qui en attendent un et n'en ont pas. Équipe HGDC seulement (GET /api/v1/org/ledger/years/{exercice}/entries).",
      args: YEAR_ARG,
      options: { missing: { type: "boolean", description: "seulement les pièces sans justificatif" } },
      examples: ["basalte ledger receipts list 2026", "basalte ledger receipts list 2026 --missing", "basalte ledger receipts list 2026 --json"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const year = this.need(values, "exercice")
    const answer = /** @type {{ entries: Entry[] }} */ (await this.http(ctx, values)(`/years/${encodeURIComponent(year)}/entries`))
    const expected = answer.entries.filter(needsReceipt)
    const missing = expected.filter((e) => e.receipts.length === 0)
    const entries = values.missing ? missing : answer.entries
    const summary = { year, expected: expected.length, missing: missing.length }
    if (ctx.output.json) {
      ctx.output.result({ ...summary, entries: entries.map(({ piece, date, label, amountCents, receipts }) => ({ piece, date, label, amountCents, receipts })) })
      return 0
    }
    const rows = entries.map((e) => [
      String(e.piece),
      e.date,
      chf(e.amountCents),
      e.label,
      e.receipts.length ? e.receipts.map((r) => `${r.name} (${r.id})`).join(", ") : needsReceipt(e) ? "à joindre" : "",
    ])
    ctx.output.list({ data: rows }, rows, "")
    ctx.output.info(`${expected.length - missing.length} pièces justifiées sur ${expected.length}.`)
    return 0
  }
}

class ReceiptsAttachCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger receipts attach",
      summary:
        "Joint un PDF à une pièce d'un exercice ouvert ; une pièce en prend plusieurs (facture, reçu, avoir). Le même PDF deux fois sur la même pièce est refusé. Équipe HGDC seulement (POST /api/v1/org/ledger/years/{exercice}/entries/{pièce}/receipts).",
      args: [...YEAR_ARG, PIECE_ARG, { name: "fichier", description: "chemin du PDF, 10 Mo au plus" }],
      examples: ["basalte ledger receipts attach 2026 12 justificatifs/infomaniak-mars.pdf"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const year = this.need(values, "exercice")
    const piece = this.need(values, "pièce")
    if (!/^\d+$/.test(piece)) throw usageError(`La pièce est un numéro (reçu : ${piece}).`)
    const path = resolve(ctx.cwd, this.need(values, "fichier"))
    let size
    try {
      size = statSync(path).size
    } catch {
      throw usageError(`Fichier illisible : ${path}.`)
    }
    if (size > MAX_RECEIPT_BYTES) throw usageError("Le PDF dépasse 10 Mo : réduis-le avant de le joindre.")
    const attached = /** @type {{ id: string }} */ (
      await this.http(ctx, values)(`/years/${encodeURIComponent(year)}/entries/${piece}/receipts`, {
        method: "POST",
        body: /** @type {BodyInit} */ (readFileSync(path)),
        query: { name: basename(path) },
        timeoutMs: 120_000,
      })
    )
    ctx.output.result(attached, `Pièce ${piece} : ${basename(path)} joint (${attached.id}).`)
    return 0
  }
}

class ReceiptsDownloadCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger receipts download",
      effect: "read",
      summary: "Télécharge un justificatif et écrit le chemin du fichier. Équipe HGDC seulement (GET /api/v1/org/ledger/receipts/{id}).",
      args: RECEIPT_ARG,
      options: downloadOptions("le nom du PDF joint"),
      examples: ["basalte ledger receipts download <id>", "basalte ledger receipts download <id> -o piece-12.pdf --force"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const target = downloadTarget(ctx, values, { binary: true, stdoutByDefault: false })
    const response = /** @type {Response} */ (await this.http(ctx, values)(`/receipts/${encodeURIComponent(id)}`, { raw: true }))
    await saveDownload(ctx, values, target, response, `justificatif-${id}.pdf`)
    return 0
  }
}

class ReceiptsRemoveCommand extends LedgerCommand {
  constructor() {
    super({
      name: "ledger receipts remove",
      effect: "destructive",
      summary: "Retire un justificatif joint par erreur et efface son fichier, tant que l'exercice est ouvert. La pièce reste. Équipe HGDC seulement (DELETE /api/v1/org/ledger/receipts/{id}).",
      args: RECEIPT_ARG,
      options: { yes: YES },
      examples: ["basalte ledger receipts remove <id> --yes"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Retirer le justificatif ${id} ? Son fichier est effacé.`, this.name)
    await http(`/receipts/${encodeURIComponent(id)}`, { method: "DELETE" })
    ctx.output.done({ id, removed: true }, `Justificatif ${id} retiré.`)
    return 0
  }
}

/** Les commandes des justificatifs, dans l'ordre de l'aide. */
export const ledgerReceipts = () => [new ReceiptsListCommand(), new ReceiptsAttachCommand(), new ReceiptsDownloadCommand(), new ReceiptsRemoveCommand()]
