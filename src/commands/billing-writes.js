// Écritures de Facturation, réservées à l'équipe HGDC : `/api/v1/org/billing/…` (routes `staff` de `convex/org/api.ts`
// du module `id`, fonctions : `convex/billing/keyWrites.ts`, ADR 0030 de basalte). Seul le jeton personnel d'un compte
// de l'équipe y passe (`basalte login`, sans --module), jamais une clé de module ; la personne doit aussi être admin de
// l'organisation visée (--org). Corps : les champs de la console (camelCase, montants en centimes, dates en
// millisecondes). Publier prend le prochain numéro légal : confirmé comme une suppression ou une annulation.

import { ApiError, createHttp, DEFAULT_API } from "../api.js"
import { ApiCommand, idArg, organizationOf } from "../api-command.js"
import { stringOf } from "../command.js"
import { BasalteError, EXIT, usageError } from "../errors.js"
import { allOf, bodyFromFile, defined, FROM_FILE, intOf, switchOf } from "../options.js"
import { confirm, YES } from "../stdin.js"
import { isPersonal, savedKey, tokenOf } from "../token.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */
/** @typedef {import("../command.js").OptionSpec} OptionSpec */

export const STAFF_ONLY =
  "Réservé à l'équipe HGDC : connecte-toi avec `basalte login` (sans --module) sur un compte de l'équipe, admin de l'organisation visée (--org). Une clé de module ne fait pas ces gestes."

/**
 * Mère des écritures de l'équipe HGDC (Facturation, et l'organisation dans `org-writes.js`) : le jeton personnel seul,
 * l'organisation dans Basalte-Organization, sous `base`.
 */
export class StaffWriteCommand extends ApiCommand {
  /** @param {ConstructorParameters<typeof ApiCommand>[1]} spec @param {string} [base] */
  constructor(spec, base = "/api/v1/org/billing") {
    super("org", spec)
    this.base = base
  }

  /**
   * Le client de `base` avec le jeton personnel (BASALTE_TOKEN, sinon `basalte login`). Le refus 403 de l'équipe
   * dit ce qu'il faut : l'équipe HGDC, admin de l'organisation.
   * @param {Context} ctx
   * @param {Values} values
   */
  http(ctx, values) {
    const token = [tokenOf(ctx.env), savedKey(ctx.env)?.token].find((candidate) => candidate && isPersonal(candidate))
    if (!token) throw new BasalteError("auth_missing", "Aucun jeton personnel trouvé.", { remedy: STAFF_ONLY, exit: EXIT.auth })
    const call = createHttp({
      token,
      api: stringOf(values.api) ?? ctx.env.BASALTE_API ?? DEFAULT_API,
      userAgent: "basalte",
      trace: ctx.output.trace,
      ...organizationOf(ctx, values, token),
      base: this.base,
    })
    /** @param {string} path @param {import("../api.js").RequestOptions} [request] */
    return async (path, request) => {
      try {
        return await call(path, { retry: "refused", ...request })
      } catch (error) {
        // Le refus de l'équipe seulement : un refus de rôle (soi-même, une personne propriétaire) garde son message.
        if (error instanceof ApiError && error.status === 403 && error.message.includes("équipe HGDC")) error.remedy = STAFF_ONLY
        throw error
      }
    }
  }
}

const path = (/** @type {string} */ base, /** @type {string} */ id, suffix = "") => `${base}/${encodeURIComponent(id)}${suffix}`

/** Le prix d'une ligne, en francs (`1500`, `1500.50`), en centimes. @param {string} raw @param {string} flag */
function cents(raw, flag) {
  const value = raw.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw usageError(`${flag} : montant en francs illisible (reçu : ${raw}). Exemple : 1500 ou 1500.50.`)
  return Math.round(Number(value) * 100)
}

/** Les lignes de `--line "libellé;quantité;prix en CHF"`, ou `undefined` sans l'option. @param {Values} values */
function linesOf(values) {
  return allOf(values, "line")?.map((line) => {
    const parts = line.split(";")
    if (parts.length !== 3) throw usageError(`--line attend « libellé;quantité;prix en CHF » (reçu : ${line}).`)
    const [label, quantity, price] = /** @type {[string, string, string]} */ (parts)
    const amount = Number(quantity.trim())
    if (!Number.isFinite(amount)) throw usageError(`--line : quantité illisible (reçu : ${quantity}).`)
    return { label: label.trim(), quantity: amount, unitPriceCents: cents(price, "--line") }
  })
}

/** Les acomptes de `--deposit "libellé;montant en CHF"`, ou `undefined` sans l'option. @param {Values} values */
function depositsOf(values) {
  return allOf(values, "deposit")?.map((deposit) => {
    const parts = deposit.split(";")
    if (parts.length !== 2) throw usageError(`--deposit attend « libellé;montant en CHF » (reçu : ${deposit}).`)
    const [label, amount] = /** @type {[string, string]} */ (parts)
    return { label: label.trim(), amountCents: cents(amount, "--deposit") }
  })
}

const DAY_MS = 86_400_000

/** `AAAA-MM-JJ` en millisecondes, à midi UTC, comme le champ de date de la console. @param {string} raw */
function dayOf(raw) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  const at = match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12) : Number.NaN
  if (!match || new Date(at).toISOString().slice(0, 10) !== raw) throw usageError(`--due attend une date AAAA-MM-JJ (reçu : ${raw}).`)
  return at
}

const LINE = /** @type {OptionSpec} */ ({
  type: "string",
  multiple: true,
  description: "ligne « libellé;quantité;prix unitaire en CHF » ; répétable. Détail et unité : --from-file",
})
const TEXTS = /** @type {Record<string, OptionSpec>} */ ({
  note: { type: "string", description: "note imprimée sur la facture" },
  subject: { type: "string", description: "objet" },
  reference: { type: "string", description: "référence du client" },
})

const DRAFT_OPTIONS = /** @type {Record<string, OptionSpec>} */ ({
  line: LINE,
  deposit: { type: "string", multiple: true, description: "acompte déjà payé « libellé;montant en CHF » ; répétable" },
  due: { type: "string", description: "échéance AAAA-MM-JJ (défaut : dans 30 jours)" },
  ...TEXTS,
  period: { type: "string", description: "période facturée (« novembre 2026 »)" },
  "from-file": FROM_FILE,
})

/**
 * Le brouillon entier : `--from-file`, complété par les options. Le serveur remplace tout le brouillon et valide.
 * @param {Context} ctx
 * @param {Values} values
 */
function draftBody(ctx, values) {
  const body = bodyFromFile(ctx.cwd, values)
  const due = stringOf(values.due)
  const draft = {
    ...body,
    ...defined({
      lines: linesOf(values),
      deposits: depositsOf(values),
      dueAt: due === undefined ? undefined : dayOf(due),
      note: stringOf(values.note),
      subject: stringOf(values.subject),
      reference: stringOf(values.reference),
      period: stringOf(values.period),
    }),
  }
  if (draft.lines === undefined) throw usageError("Donne au moins une ligne : --line \"Site web;1;1500\" (ou --from-file).")
  return { dueAt: Date.now() + 30 * DAY_MS, note: "", ...draft }
}

class InvoicesCreateCommand extends StaffWriteCommand {
  constructor() {
    super({
      name: "billing invoices create",
      summary: "Crée un brouillon de facture ; le client ne le voit pas avant la publication. Équipe HGDC seulement (POST /api/v1/org/billing/invoices).",
      options: DRAFT_OPTIONS,
      examples: [
        "basalte billing invoices create --org kfisa --line \"Site web;1;1500\" --due 2026-12-31",
        "basalte billing invoices create --org kfisa --from-file facture.json --json",
      ],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)("/invoices", { method: "POST", json: draftBody(ctx, values) }))
    if (!ctx.output.json) ctx.output.info("Brouillon créé. Publie-le avec `basalte billing invoices publish`.")
    ctx.output.result(created, created.id)
    return 0
  }
}

class InvoicesUpdateCommand extends StaffWriteCommand {
  constructor() {
    super({
      name: "billing invoices update",
      summary: "Remplace un brouillon entier (lignes, acomptes, échéance, textes) ; une facture publiée ne change plus. Équipe HGDC seulement (PATCH /api/v1/org/billing/invoices/{id}).",
      args: idArg("identifiant du brouillon"),
      options: DRAFT_OPTIONS,
      examples: ["basalte billing invoices update <id> --line \"Site web;1;1800\" --due 2027-01-15"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    await this.http(ctx, values)(path("/invoices", id), { method: "PATCH", json: draftBody(ctx, values) })
    ctx.output.done({ id, updated: true }, `Brouillon ${id} modifié.`)
    return 0
  }
}

/**
 * Un geste sans corps sur une ressource : `POST` ou `DELETE` sur son adresse, avec la confirmation s'il ne se rattrape
 * pas. `question` : sans elle, aucune confirmation.
 */
class GestureCommand extends StaffWriteCommand {
  /**
   * @param {{ name: string, summary: string, base: string, suffix?: string, method?: "POST" | "DELETE",
   *   what: string, question?: string, done: string, effect?: "write" | "destructive", result?: (answer: any) => [Record<string, unknown>, string] }} spec
   */
  constructor(spec) {
    super({
      name: spec.name,
      effect: spec.effect ?? (spec.question ? "destructive" : "write"),
      summary: spec.summary,
      args: idArg(spec.what),
      options: spec.question ? { yes: YES } : {},
      examples: [`basalte ${spec.name} <id>${spec.question ? " --yes" : ""}`],
    })
    this.spec = spec
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    const { spec } = this
    if (spec.question) await confirm(ctx, values, spec.question.replace("{id}", id), this.name)
    const answer = await http(path(spec.base, id, spec.suffix), { method: spec.method ?? "POST" })
    if (spec.result) {
      const [data, text] = spec.result(answer)
      ctx.output.result(data, text)
    } else ctx.output.done({ id, done: true }, spec.done.replace("{id}", id))
    return 0
  }
}

const invoice = "identifiant de la facture"
const InvoicesDeleteCommand = () =>
  new GestureCommand({
    name: "billing invoices delete",
    summary: "Supprime un brouillon de facture ; une facture publiée ne se supprime jamais, elle s'annule. Équipe HGDC seulement (DELETE /api/v1/org/billing/invoices/{id}).",
    base: "/invoices",
    method: "DELETE",
    what: invoice,
    question: "Supprimer le brouillon {id} ? C'est sans retour.",
    done: "Brouillon {id} supprimé.",
  })
const InvoicesPublishCommand = () =>
  new GestureCommand({
    name: "billing invoices publish",
    summary: "Publie un brouillon : prend le prochain numéro légal, produit le PDF et l'envoie au client. Équipe HGDC seulement (POST /api/v1/org/billing/invoices/{id}/publish).",
    base: "/invoices",
    suffix: "/publish",
    what: invoice,
    question: "Publier le brouillon {id} ? Il prend le prochain numéro légal et ne se modifie plus.",
    done: "",
    effect: "write",
    result: (/** @type {{ number: string }} */ answer) => [answer, answer.number],
  })
const InvoicesRenderCommand = () =>
  new GestureCommand({
    name: "billing invoices render",
    summary: "Refait le PDF d'une facture publiée qui n'en a pas (rendu interrompu). Équipe HGDC seulement (POST /api/v1/org/billing/invoices/{id}/render).",
    base: "/invoices",
    suffix: "/render",
    what: invoice,
    done: "PDF de {id} en préparation.",
  })
const InvoicesPaidCommand = () =>
  new GestureCommand({
    name: "billing invoices paid",
    summary: "Marque une facture payée, à la date du jour. Équipe HGDC seulement (POST /api/v1/org/billing/invoices/{id}/paid).",
    base: "/invoices",
    suffix: "/paid",
    what: invoice,
    done: "Facture {id} payée.",
  })
const InvoicesUnpaidCommand = () =>
  new GestureCommand({
    name: "billing invoices unpaid",
    summary: "Annule le paiement d'une facture : elle redevient à payer. Équipe HGDC seulement (POST /api/v1/org/billing/invoices/{id}/unpaid).",
    base: "/invoices",
    suffix: "/unpaid",
    what: invoice,
    done: "Facture {id} de nouveau à payer.",
  })
const InvoicesCancelCommand = () =>
  new GestureCommand({
    name: "billing invoices cancel",
    summary: "Annule une facture publiée ; son numéro reste pris. Équipe HGDC seulement (POST /api/v1/org/billing/invoices/{id}/cancel).",
    base: "/invoices",
    suffix: "/cancel",
    what: invoice,
    question: "Annuler la facture {id} ? Son numéro reste pris, c'est sans retour.",
    done: "Facture {id} annulée.",
  })

class ContractsRequestCommand extends StaffWriteCommand {
  constructor() {
    super({
      name: "billing contracts request",
      summary: "Demande la signature d'un contrat déposé à un admin du client, qui reçoit un e-mail. Équipe HGDC seulement (POST /api/v1/org/billing/contracts/{id}/signature).",
      args: idArg("identifiant du contrat (`basalte billing contracts list`)"),
      options: { signer: { type: "string", description: "identifiant de l'admin du client qui signe (`basalte org members`)" } },
      examples: ["basalte billing contracts request <id> --signer <user_id>"],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const signerUserId = this.need(values, "signer")
    await this.http(ctx, values)(path("/contracts", id, "/signature"), { method: "POST", json: { signerUserId } })
    ctx.output.done({ id, signerUserId, requested: true }, `Signature de ${id} demandée.`)
    return 0
  }
}

const ContractsCancelCommand = () =>
  new GestureCommand({
    name: "billing contracts cancel",
    summary: "Annule un contrat en brouillon ou en attente de signature : plus rien ne se signe. Équipe HGDC seulement (POST /api/v1/org/billing/contracts/{id}/cancel).",
    base: "/contracts",
    suffix: "/cancel",
    what: "identifiant du contrat",
    question: "Annuler le contrat {id} ? Plus rien ne se signera, c'est sans retour.",
    done: "Contrat {id} annulé.",
  })

const SCHEDULE_OPTIONS = /** @type {Record<string, OptionSpec>} */ ({
  cadence: { type: "string", description: "rythme en mois : 1 (chaque mois), 3 (trimestre) ou 12 (année)" },
  day: { type: "string", description: "jour d'émission, de 1 à 28 (défaut : 1)" },
  "due-days": { type: "string", description: "délai de paiement en jours" },
  line: LINE,
  ...TEXTS,
  end: { type: "string", description: "dernier mois facturé AAAA-MM (défaut : sans fin)" },
  email: { type: "boolean", description: "envoie chaque facture par e-mail (défaut)" },
  "no-email": { type: "boolean", description: "n'envoie pas les factures par e-mail" },
  "from-file": FROM_FILE,
})

/**
 * Le modèle d'un abonnement : `--from-file`, complété par les options. `start` : à la création seulement.
 * @param {Context} ctx
 * @param {Values} values
 */
function scheduleBody(ctx, values) {
  const body = {
    ...bodyFromFile(ctx.cwd, values),
    ...defined({
      cadenceMonths: intOf(values, "cadence"),
      issueDay: intOf(values, "day"),
      dueDays: intOf(values, "due-days"),
      lines: linesOf(values),
      note: stringOf(values.note),
      subject: stringOf(values.subject),
      reference: stringOf(values.reference),
      startMonth: stringOf(values.start),
      endMonth: stringOf(values.end),
      sendByEmail: switchOf(values, "email", "no-email"),
    }),
  }
  for (const [field, flag] of /** @type {const} */ ([["cadenceMonths", "cadence"], ["dueDays", "due-days"], ["lines", "line"]]))
    if (body[field] === undefined) throw usageError(`Donne --${flag} (ou --from-file).`)
  return { note: "", ...body }
}

class SchedulesCreateCommand extends StaffWriteCommand {
  constructor() {
    super({
      name: "billing schedules create",
      summary: "Crée un abonnement : une facture publiée chaque période, au jour choisi. Équipe HGDC seulement (POST /api/v1/org/billing/schedules).",
      options: { ...SCHEDULE_OPTIONS, start: { type: "string", description: "premier mois facturé AAAA-MM (défaut : ce mois-ci)" } },
      examples: ["basalte billing schedules create --org kfisa --cadence 1 --due-days 30 --line \"Hébergement;1;49\""],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const created = /** @type {{ id: string }} */ (await this.http(ctx, values)("/schedules", { method: "POST", json: scheduleBody(ctx, values) }))
    ctx.output.result(created, created.id)
    return 0
  }
}

class SchedulesUpdateCommand extends StaffWriteCommand {
  constructor() {
    super({
      name: "billing schedules update",
      summary: "Remplace le modèle d'un abonnement pour les périodes à venir ; les factures émises ne changent pas. Équipe HGDC seulement (PATCH /api/v1/org/billing/schedules/{id}).",
      args: idArg("identifiant de l'abonnement (`basalte billing schedules`)"),
      options: SCHEDULE_OPTIONS,
      examples: ["basalte billing schedules update <id> --cadence 12 --due-days 30 --line \"Hébergement;1;490\""],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    await this.http(ctx, values)(path("/schedules", id), { method: "PATCH", json: scheduleBody(ctx, values) })
    ctx.output.done({ id, updated: true }, `Abonnement ${id} modifié.`)
    return 0
  }
}

/** Met en pause ou reprend un abonnement (`PUT …/schedules/{id}/active`). */
class ScheduleActiveCommand extends StaffWriteCommand {
  /** @param {boolean} active */
  constructor(active) {
    const name = `billing schedules ${active ? "enable" : "disable"}`
    super({
      name,
      summary: active
        ? "Reprend un abonnement en pause, à la prochaine période. Équipe HGDC seulement (PUT /api/v1/org/billing/schedules/{id}/active)."
        : "Met un abonnement en pause : plus aucune facture jusqu'à la reprise. Équipe HGDC seulement (PUT /api/v1/org/billing/schedules/{id}/active).",
      args: idArg("identifiant de l'abonnement"),
      examples: [`basalte ${name} <id>`],
    })
    this.active = active
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    await this.http(ctx, values)(path("/schedules", id, "/active"), { method: "PUT", json: { active: this.active } })
    ctx.output.done({ id, active: this.active }, `Abonnement ${id} ${this.active ? "repris" : "en pause"}.`)
    return 0
  }
}
const SchedulesEnableCommand = () => new ScheduleActiveCommand(true)
const SchedulesDisableCommand = () => new ScheduleActiveCommand(false)

const SchedulesDeleteCommand = () =>
  new GestureCommand({
    name: "billing schedules delete",
    summary: "Supprime un abonnement ; les factures déjà émises restent. Équipe HGDC seulement (DELETE /api/v1/org/billing/schedules/{id}).",
    base: "/schedules",
    method: "DELETE",
    what: "identifiant de l'abonnement",
    question: "Supprimer l'abonnement {id} ? C'est sans retour.",
    done: "Abonnement {id} supprimé.",
  })
const SchedulesIssueCommand = () =>
  new GestureCommand({
    name: "billing schedules issue",
    summary: "Émet maintenant la facture de la période en cours et la publie (numéro légal), sans toucher au calendrier. Équipe HGDC seulement (POST /api/v1/org/billing/schedules/{id}/issue).",
    base: "/schedules",
    suffix: "/issue",
    what: "identifiant de l'abonnement",
    question: "Émettre la facture de la période en cours pour {id} ? Elle prend le prochain numéro légal.",
    done: "",
    effect: "write",
    result: (/** @type {{ invoiceId: string }} */ answer) => [answer, answer.invoiceId],
  })

class ProfileSetCommand extends StaffWriteCommand {
  constructor() {
    super({
      name: "billing profile set",
      summary: "Écrit le profil de facturation entier : adresse du bulletin QR, e-mail qui reçoit les factures, contact, IDE. Équipe HGDC seulement (PUT /api/v1/org/billing/profile).",
      options: {
        name: { type: "string", description: "raison sociale" },
        street: { type: "string", description: "rue" },
        number: { type: "string", description: "numéro" },
        extra: { type: "string", description: "complément d'adresse" },
        "postal-code": { type: "string", description: "NPA" },
        locality: { type: "string", description: "localité" },
        country: { type: "string", description: "pays, code ISO à deux lettres (défaut : CH)" },
        email: { type: "string", description: "adresse qui reçoit les factures" },
        contact: { type: "string", description: "personne de contact" },
        uid: { type: "string", description: "numéro IDE (CHE-123.456.789)" },
        "from-file": FROM_FILE,
      },
      examples: [
        "basalte billing profile set --org kfisa --name \"KFI SA\" --street \"Rue du Lac\" --number 1 --postal-code 1000 --locality Lausanne --email compta@kfi.ch",
      ],
    })
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const base = bodyFromFile(ctx.cwd, values)
    const address = {
      name: "",
      street: "",
      number: "",
      extra: "",
      postalCode: "",
      locality: "",
      country: "CH",
      .../** @type {object} */ (base.address ?? {}),
      ...defined({
        name: stringOf(values.name),
        street: stringOf(values.street),
        number: stringOf(values.number),
        extra: stringOf(values.extra),
        postalCode: stringOf(values["postal-code"]),
        locality: stringOf(values.locality),
        country: stringOf(values.country),
      }),
    }
    const body = { ...base, address, ...defined({ email: stringOf(values.email), contactName: stringOf(values.contact), uid: stringOf(values.uid) }) }
    await this.http(ctx, values)("/profile", { method: "PUT", json: body })
    ctx.output.done({ saved: true }, "Profil de facturation enregistré.")
    return 0
  }
}

const FilesDeleteCommand = () =>
  new GestureCommand({
    name: "billing files delete",
    summary: "Supprime un fichier de l'onglet Fichiers. Équipe HGDC seulement (DELETE /api/v1/org/billing/files/{id}).",
    base: "/files",
    method: "DELETE",
    what: "identifiant du fichier (`basalte billing files list`)",
    question: "Supprimer le fichier {id} ? C'est sans retour.",
    done: "Fichier {id} supprimé.",
  })

/** Les écritures de Facturation, dans l'ordre de l'aide : factures, contrats, abonnements, profil, fichiers. */
export const billingWrites = () => [
  new InvoicesCreateCommand(),
  new InvoicesUpdateCommand(),
  InvoicesDeleteCommand(),
  InvoicesPublishCommand(),
  InvoicesRenderCommand(),
  InvoicesPaidCommand(),
  InvoicesUnpaidCommand(),
  InvoicesCancelCommand(),
  new ContractsRequestCommand(),
  ContractsCancelCommand(),
  new SchedulesCreateCommand(),
  new SchedulesUpdateCommand(),
  SchedulesEnableCommand(),
  SchedulesDisableCommand(),
  SchedulesDeleteCommand(),
  SchedulesIssueCommand(),
  new ProfileSetCommand(),
  FilesDeleteCommand(),
]
