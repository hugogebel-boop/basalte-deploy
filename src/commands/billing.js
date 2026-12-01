// Famille `billing` : la facturation de l'organisation en lecture seule, `/api/v1/org/billing/…` (routes :
// `convex/org/api.ts` du module `id`, fonctions : `convex/billing/keyReads.ts` et `downloads.ts`, ADR 0020). Les formes
// sont celles de la console (camelCase, montants en centimes, dates en millisecondes). Une clé n'y lit que si un admin a
// coché « Lire la facturation » à sa création ; la CLI essaie les clés du poste l'une après l'autre (`OrgCommand`).
// Les écritures de l'équipe HGDC (brouillons, publication, paiement, abonnements, profil) : `billing-writes.js`.
// Déposer un fichier ou un contrat et signer restent dans la console.

import { idArg, OrgCommand, paging } from "../api-command.js"
import { ApiError } from "../api.js"
import { stringOf } from "../command.js"
import { downloadOptions, downloadTarget, saveDownload } from "../download.js"
import { chf, grouped, zurich, zurichDay } from "../format.js"
import { align } from "../output.js"

/**
 * @typedef {{ id: string, status: string, number: string | null, totalCents: number, dueAt: number,
 *   publishedAt: number | null, paidAt: number | null, hasPdf: boolean, fromSchedule: boolean,
 *   scheduleId: string | null }} Invoice
 * @typedef {Invoice & { lines: { label: string, detail?: string, quantity: number, unit?: string, unitPriceCents: number }[],
 *   deposits: { label: string, amountCents: number }[], note: string | null, subject: string | null,
 *   reference: string | null, period: string | null, cancelledAt: number | null }} InvoiceDetail
 * @typedef {{ id: string, title: string, status: string, signerName: string | null, requestedAt: number | null,
 *   signedAt: number | null }} Contract
 * @typedef {{ id: string, name: string, contentType: string, size: number, byStaff: boolean, createdAt: number }} BillingFile
 * @typedef {{ id: string, subject: string | null, cadenceMonths: number, issueDay: number, totalCents: number,
 *   state: string, nextIssueAt: number | null, endMonth: string | null }} Schedule
 * @typedef {{ address: { name: string, street: string, number: string, extra: string, postalCode: string,
 *   locality: string, country: string }, email: string, contactName: string, uid: string, updatedAt: number }} Profile
 */

/** @template T @typedef {{ data: T[], has_more: boolean, next_cursor: string | null }} Page */

const INVOICE = /** @type {Record<string, string>} */ ({ published: "à payer", paid: "payée", cancelled: "annulée" })
const CONTRACT = /** @type {Record<string, string>} */ ({ awaiting_signature: "à signer", signed: "signé", cancelled: "annulé" })
const EVENT = /** @type {Record<string, string>} */ ({
  requested: "signature demandée",
  reminded: "rappel",
  consented: "consentement",
  code_sent: "code envoyé",
  code_failed: "code faux",
  signed: "signé",
  cancelled: "annulé",
})
const CADENCE = /** @type {Record<number, string>} */ ({ 1: "chaque mois", 3: "chaque trimestre", 12: "chaque année" })
const STATE = /** @type {Record<string, string>} */ ({ active: "actif", paused: "en pause", ended: "terminé" })

/** Une page d'une liste de la facturation. @param {OrgCommand} command @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values @param {string} path */
const pageOf = async (command, ctx, values, path) =>
  await command.http(ctx, values)(path, { query: { limit: stringOf(values.limit), cursor: stringOf(values.cursor) } })

export class InvoicesListCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing invoices list",
      effect: "read",
      summary: "Liste les factures publiées, les plus récentes d'abord : numéro, état, montant, échéance (GET /api/v1/org/billing/invoices).",
      options: paging("cursor"),
      examples: ["basalte billing invoices list", "basalte billing invoices list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {Page<Invoice>} */ (await pageOf(this, ctx, values, "/invoices"))
    const rows = page.data.map((i) => [
      i.id,
      i.number ?? "",
      INVOICE[i.status] ?? i.status,
      chf(i.totalCents),
      i.paidAt ? `payée le ${zurichDay(i.paidAt)}` : `échéance ${zurichDay(i.dueAt)}`,
    ])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

export class InvoicesGetCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing invoices get",
      effect: "read",
      summary: "Montre une facture : numéro, état, montant, échéance, lignes et acomptes (GET /api/v1/org/billing/invoices/{id}).",
      args: idArg("identifiant de la facture (`basalte billing invoices list`)"),
      examples: ["basalte billing invoices get <id>", "basalte billing invoices get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const i = /** @type {InvoiceDetail} */ (await this.http(ctx, values)(`/invoices/${encodeURIComponent(this.need(values, "id"))}`))
    const lines = align([
      ["Ligne", "Quantité", "Prix unitaire"],
      ...i.lines.map((l) => [l.detail ? `${l.label} (${l.detail})` : l.label, `${grouped(l.quantity, Number.isInteger(l.quantity) ? 0 : 2)}${l.unit ? ` ${l.unit}` : ""}`, chf(l.unitPriceCents)]),
      ...i.deposits.map((d) => [`Acompte : ${d.label}`, "", chf(-d.amountCents)]),
    ])
    ctx.output.fields(
      i,
      [
        ["Identifiant", i.id],
        ["Numéro", i.number],
        ["État", INVOICE[i.status] ?? i.status],
        ["Montant", chf(i.totalCents)],
        ["Échéance", zurichDay(i.dueAt)],
        ["Publiée le", zurichDay(i.publishedAt)],
        ["Payée le", zurichDay(i.paidAt)],
        ["Annulée le", zurichDay(i.cancelledAt)],
        ["Objet", i.subject],
        ["Référence", i.reference],
        ["Période", i.period],
        ["Abonnement", i.scheduleId],
        ["Note", i.note],
        ["PDF", i.hasPdf ? `basalte billing invoices download ${i.id}` : "en préparation"],
      ],
      lines,
    )
    return 0
  }
}

export class InvoicesDownloadCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing invoices download",
      effect: "read",
      summary: "Télécharge le PDF d'une facture et écrit le chemin du fichier (GET /api/v1/org/billing/invoices/{id}/pdf).",
      args: idArg("identifiant de la facture (`basalte billing invoices list`)"),
      options: downloadOptions("le nom donné par l'API, tiré du numéro de la facture"),
      examples: ["basalte billing invoices download <id>", "basalte billing invoices download <id> -o facture.pdf", "basalte billing invoices download <id> -o - > facture.pdf"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const target = downloadTarget(ctx, values, { binary: true, stdoutByDefault: false })
    const response = /** @type {Response} */ (await this.http(ctx, values)(`/invoices/${encodeURIComponent(id)}/pdf`, { raw: true }))
    await saveDownload(ctx, values, target, response, `facture-${id}.pdf`)
    return 0
  }
}

export class ContractsListCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing contracts list",
      effect: "read",
      summary: "Liste les contrats : titre, état, signataire, dates (GET /api/v1/org/billing/contracts).",
      options: paging("cursor"),
      examples: ["basalte billing contracts list", "basalte billing contracts list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {Page<Contract>} */ (await pageOf(this, ctx, values, "/contracts"))
    const rows = page.data.map((c) => [c.id, c.title, CONTRACT[c.status] ?? c.status, c.signerName ?? "", c.signedAt ? `signé le ${zurichDay(c.signedAt)}` : ""])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

export class ContractsGetCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing contracts get",
      effect: "read",
      summary: "Montre un contrat, ses empreintes SHA-256 et l'historique de sa signature (GET /api/v1/org/billing/contracts/{id}).",
      args: idArg("identifiant du contrat (`basalte billing contracts list`)"),
      examples: ["basalte billing contracts get <id>", "basalte billing contracts get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ contract: Contract & { originalSha256: string, signedSha256: string | null },
      events: { kind: string, at: number, who: string | null }[] }} */ (await this.http(ctx, values)(`/contracts/${encodeURIComponent(this.need(values, "id"))}`))
    const c = answer.contract
    const events = answer.events.map((e) => `  ${zurich(e.at)}  ${EVENT[e.kind] ?? e.kind}${e.who ? ` (${e.who})` : ""}`)
    ctx.output.fields(
      answer,
      [
        ["Identifiant", c.id],
        ["Titre", c.title],
        ["État", CONTRACT[c.status] ?? c.status],
        ["Signataire", c.signerName],
        ["Demandé le", zurich(c.requestedAt)],
        ["Signé le", zurich(c.signedAt)],
        ["SHA-256 original", c.originalSha256],
        ["SHA-256 signé", c.signedSha256],
      ],
      events.length ? ["Historique :", ...events] : [],
    )
    return 0
  }
}

export class ContractsDownloadCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing contracts download",
      effect: "read",
      summary: "Télécharge l'original d'un contrat, ou avec --signed sa copie signée, et écrit le chemin du fichier (GET /api/v1/org/billing/contracts/{id}/pdf).",
      args: idArg("identifiant du contrat (`basalte billing contracts list`)"),
      options: {
        signed: { type: "boolean", description: "la copie signée plutôt que l'original" },
        ...downloadOptions("le nom donné par l'API, tiré du titre du contrat"),
      },
      examples: ["basalte billing contracts download <id>", "basalte billing contracts download <id> --signed -o contrat-signe.pdf"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const signed = values.signed === true
    const target = downloadTarget(ctx, values, { binary: true, stdoutByDefault: false })
    const path = `/contracts/${encodeURIComponent(id)}/pdf`
    /** @type {Response} */
    let response
    try {
      response = await this.http(ctx, values)(path, { raw: true, query: { copy: signed ? "signed" : "original" } })
    } catch (error) {
      // La copie signée n'existe qu'une fois le contrat signé : l'API répond 404 avant.
      if (signed && error instanceof ApiError && error.status === 404) {
        error.message = "Pas de copie signée : le contrat n'est pas encore signé (ou l'identifiant est inconnu)."
        error.remedy = `L'original se télécharge sans --signed. L'état du contrat : \`basalte billing contracts get ${id}\`.`
      }
      throw error
    }
    await saveDownload(ctx, values, target, response, `contrat-${id}${signed ? "-signe" : ""}.pdf`)
    return 0
  }
}

export class FilesListCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing files list",
      effect: "read",
      summary: "Liste les fichiers de l'onglet Fichiers : nom, taille, type, date, qui l'a déposé (GET /api/v1/org/billing/files).",
      options: paging("cursor"),
      examples: ["basalte billing files list", "basalte billing files list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {Page<BillingFile>} */ (await pageOf(this, ctx, values, "/files"))
    const rows = page.data.map((f) => [f.id, f.name, `${grouped(Math.ceil(f.size / 1024))} Ko`, f.contentType, zurichDay(f.createdAt) ?? "", f.byStaff ? "par HGDC" : "par l'organisation"])
    ctx.output.list(page, rows, "--cursor")
    return 0
  }
}

export class FilesDownloadCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing files download",
      effect: "read",
      summary: "Télécharge un fichier de l'onglet Fichiers et écrit le chemin du fichier (GET /api/v1/org/billing/files/{id}/content).",
      args: idArg("identifiant du fichier (`basalte billing files list`)"),
      options: downloadOptions("le nom du fichier déposé"),
      examples: ["basalte billing files download <id>", "basalte billing files download <id> -o offre.pdf --force"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const target = downloadTarget(ctx, values, { binary: true, stdoutByDefault: false })
    const response = /** @type {Response} */ (await this.http(ctx, values)(`/files/${encodeURIComponent(id)}/content`, { raw: true }))
    await saveDownload(ctx, values, target, response, `fichier-${id}`)
    return 0
  }
}

export class ProfileCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing profile",
      effect: "read",
      summary: "Montre le profil de facturation : adresse, e-mail, contact, IDE (GET /api/v1/org/billing/profile).",
      examples: ["basalte billing profile", "basalte billing profile --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const answer = /** @type {{ profile: Profile | null }} */ (await this.http(ctx, values)("/profile"))
    const p = answer.profile
    if (!p) {
      ctx.output.result(answer, "Aucun profil de facturation : il se remplit dans la console, onglet Facturation.")
      return 0
    }
    const a = p.address
    ctx.output.fields(answer, [
      ["Nom", a.name],
      ["Adresse", [a.street, a.number].filter(Boolean).join(" ")],
      ["Complément", a.extra],
      ["Localité", [a.postalCode, a.locality].filter(Boolean).join(" ")],
      ["Pays", a.country],
      ["E-mail", p.email],
      ["Contact", p.contactName],
      ["IDE", p.uid],
      ["Mis à jour le", zurich(p.updatedAt)],
    ])
    return 0
  }
}

export class SchedulesCommand extends OrgCommand {
  constructor() {
    super("billing", {
      name: "billing schedules",
      effect: "read",
      summary: "Liste les abonnements : objet, rythme, montant, état, prochaine facture (GET /api/v1/org/billing/schedules).",
      examples: ["basalte billing schedules", "basalte billing schedules --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: Schedule[] }} */ (await this.http(ctx, values)("/schedules"))
    const rows = page.data.map((s) => [
      s.id,
      s.subject ?? "",
      CADENCE[s.cadenceMonths] ?? `tous les ${s.cadenceMonths} mois`,
      chf(s.totalCents),
      STATE[s.state] ?? s.state,
      s.nextIssueAt ? `prochaine le ${zurichDay(s.nextIssueAt)}` : "",
    ])
    ctx.output.list(page, rows, "")
    return 0
  }
}
