// Import de contacts d'E-mails : `POST /api/v1/mail/contacts/import`, 500 contacts au plus par appel (contrat :
// `key.openapi.json` du module). La CLI lit un CSV ou un JSON, vérifie chaque adresse avant tout envoi, puis envoie
// les lots l'un après l'autre et additionne les compteurs. Au premier lot refusé, elle s'arrête et dit d'où reprendre :
// un lot est une seule transaction, rien n'en est écrit quand il est refusé.

import { ApiCommand, FULL_KEY, withKeyRemedy } from "../api-command.js"
import { stringOf } from "../command.js"
import { parseCsv } from "../csv.js"
import { BasalteError, EXIT, usageError } from "../errors.js"
import { intOf, readText } from "../options.js"

/**
 * @typedef {{ email: string, first_name?: string, last_name?: string, properties?: Record<string, string> }} ImportContact
 * @typedef {{ row: number, line?: number, contact: ImportContact, reason?: string }} Row `row` : numéro du contact
 *   (1 pour le premier après l'en-tête), `line` : ligne du fichier CSV où il commence
 * @typedef {{ imported: number, created: number, skipped: number }} Counters
 */

const CHUNK = 500
const SHOWN = 20
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const FIELDS = ["email", "first_name", "last_name"]

/** « 3 contacts », « 1 contact ». @param {number} count @param {string} word */
const plural = (count, word) => `${count} ${word}${count > 1 ? "s" : ""}`

/** Ce qui ne va pas dans une adresse, ou `undefined`. @param {unknown} email */
const emailProblem = (email) =>
  typeof email !== "string" || email.trim() === "" ? "adresse e-mail absente" : EMAIL.test(email.trim()) ? undefined : `adresse e-mail illisible : ${email}`

/** « contact 5 (ligne 7) ». @param {Row} r */
const where = (r) => `contact ${r.row}${r.line ? ` (ligne ${r.line})` : ""}`

/**
 * Les contacts d'un CSV : `email`, `first_name`, `last_name`, toute autre colonne en propriété. Une cellule vide
 * n'envoie rien.
 * @param {string} text
 * @returns {Row[]}
 */
function csvRows(text) {
  const [head, ...records] = parseCsv(text)
  if (!head) throw usageError("Fichier vide : aucune ligne d'en-tête.")
  const header = head.cells.map((name) => name.trim())
  const known = header.map((name) => (FIELDS.includes(name.toLowerCase()) ? name.toLowerCase() : name))
  if (!known.includes("email"))
    throw usageError(`Colonne email absente de l'en-tête : ${header.join(", ")}.`, "La première ligne nomme les colonnes : email, first_name, last_name, puis tes propriétés.")
  return records.map(({ cells, line }, index) => {
    /** @type {Record<string, string>} */
    const properties = {}
    /** @type {ImportContact} */
    const contact = { email: "" }
    known.forEach((name, column) => {
      const value = (cells[column] ?? "").trim()
      if (name === "" || value === "") return
      if (name === "email" || name === "first_name" || name === "last_name") contact[name] = value
      else properties[name] = value
    })
    if (Object.keys(properties).length) contact.properties = properties
    const reason = cells.length > header.length ? `${cells.length} colonnes, l'en-tête en a ${header.length}` : emailProblem(contact.email)
    return { row: index + 1, line, contact, ...(reason ? { reason } : {}) }
  })
}

/**
 * Ce qui ne va pas dans un contact du JSON (forme de l'API), ou `undefined`.
 * @param {unknown} item
 */
function jsonProblem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return "pas un objet"
  const record = /** @type {Record<string, unknown>} */ (item)
  const extra = Object.keys(record).filter((key) => ![...FIELDS, "properties"].includes(key))
  if (extra.length) return `champ inconnu : ${extra.join(", ")}`
  for (const key of ["first_name", "last_name"]) if (record[key] !== undefined && typeof record[key] !== "string") return `${key} n'est pas un texte`
  const { properties } = record
  if (properties !== undefined && (!properties || typeof properties !== "object" || Object.values(properties).some((v) => typeof v !== "string")))
    return "properties doit être un objet de textes"
  return emailProblem(record.email)
}

/** Les contacts d'un JSON : un tableau d'objets au format de l'API. @param {string} text @param {string} path @returns {Row[]} */
function jsonRows(text, path) {
  /** @type {unknown} */
  let items
  try {
    items = JSON.parse(text)
  } catch {
    throw usageError(`JSON illisible : ${path}.`)
  }
  if (!Array.isArray(items)) throw usageError(`${path} : le JSON doit être un tableau de contacts.`, 'Exemple : [{"email": "anne@exemple.ch", "first_name": "Anne"}]')
  return items.map((item, index) => {
    const reason = jsonProblem(item)
    return { row: index + 1, contact: /** @type {ImportContact} */ (item), ...(reason ? { reason } : {}) }
  })
}

/** Les contacts du fichier : JSON s'il finit en .json ou commence par `[`, CSV sinon. @param {string} cwd @param {string} path */
function readRows(cwd, path) {
  const text = readText(cwd, path).replace(/^\uFEFF/, "")
  return path.toLowerCase().endsWith(".json") || text.trimStart().startsWith("[") ? jsonRows(text, path) : csvRows(text)
}

export class ContactsImportCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail contacts import",
      effect: "write",
      summary:
        "Importe des contacts d'un fichier CSV (en-tête : email, first_name, last_name, toute autre colonne en propriété) ou JSON (tableau de contacts), par lots de 500 (POST /api/v1/mail/contacts/import). Un contact déjà connu est complété.",
      args: [{ name: "fichier", description: "chemin du fichier .csv ou .json" }],
      options: {
        list: { type: "string", description: "identifiant de la liste où ajouter chaque contact importé (`basalte mail lists list`)" },
        "skip-invalid": { type: "boolean", description: "laisse de côté les contacts sans adresse lisible au lieu de tout refuser" },
        "from-row": { type: "string", description: "reprend au contact n° N (1 : le premier après l'en-tête), après un échec" },
        "dry-run": { type: "boolean", description: "lit et vérifie le fichier, compte les lots, sans rien envoyer" },
      },
      examples: [
        "basalte mail contacts import contacts.csv --list <liste>",
        "basalte mail contacts import contacts.csv --dry-run",
        "basalte mail contacts import contacts.json --from-row 1001 --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { output } = ctx
    const from = intOf(values, "from-row") ?? 1
    if (from < 1) throw usageError(`--from-row attend un numéro de contact, 1 ou plus (reçu : ${from}).`)
    const list = stringOf(values.list)
    const rows = readRows(ctx.cwd, this.need(values, "fichier"))
    if (from > rows.length) throw usageError(`--from-row ${from} : le fichier n'a que ${plural(rows.length, "contact")}.`)
    const selected = rows.filter((r) => r.row >= from)
    const bad = selected.filter((r) => r.reason)
    const good = selected.filter((r) => !r.reason)
    const badLines = bad.slice(0, SHOWN).map((r) => `${where(r)} : ${r.reason}`)
    if (bad.length > SHOWN) badLines.push(`… et ${bad.length - SHOWN} de plus.`)
    const chunks = Array.from({ length: Math.ceil(good.length / CHUNK) }, (_, k) => good.slice(k * CHUNK, (k + 1) * CHUNK))

    if (values["dry-run"]) {
      if (!output.json) for (const line of badLines) output.info(line)
      const data = { dry_run: true, rows: selected.length, valid: good.length, invalid: bad.map((r) => ({ row: r.row, line: r.line ?? null, reason: r.reason })), chunks: chunks.length }
      output.done(data, `Essai : ${plural(selected.length, "contact")} lus, ${good.length} valides, ${bad.length} invalides ; ${plural(chunks.length, "envoi")} de ${CHUNK} au plus. Rien n'a été envoyé.`)
      // Code 1 : l'import refuserait ce fichier tel quel.
      return bad.length && !values["skip-invalid"] ? EXIT.error : EXIT.ok
    }
    if (bad.length && !values["skip-invalid"])
      throw usageError(
        `${plural(bad.length, "contact")} sans adresse lisible, rien n'a été envoyé :\n${badLines.join("\n")}`,
        "Corrige le fichier, ou relance avec --skip-invalid pour les laisser de côté.",
      )
    if (!good.length) throw usageError("Aucun contact à importer.")
    if (!output.json) for (const line of badLines) output.info(`Laissé de côté : ${line}`)

    const http = this.http(ctx, values)
    const progress = Boolean(output.stderr.isTTY) && !output.json
    /** @type {Counters} */
    const total = { imported: 0, created: 0, skipped: 0 }
    let sent = 0
    for (const chunk of chunks) {
      const json = { contacts: chunk.map((r) => r.contact), ...(list ? { list_id: list } : {}) }
      /** @type {Counters} */
      let counters
      try {
        // Rejoué après une panne, un lot pourrait être compté deux fois : seul un 429 se rejoue.
        counters = /** @type {Counters} */ (await withKeyRemedy(http("/contacts/import", { method: "POST", json, retry: "refused" }), FULL_KEY.mail))
      } catch (error) {
        if (progress) output.stderr.write("\n")
        if (error instanceof BasalteError) {
          const resume = `${plural(sent, "contact")} importés avant l'échec. Reprends avec --from-row ${chunk[0]?.row} (même commande).`
          error.remedy = error.remedy ? `${error.remedy} ${resume}` : resume
        }
        throw error
      }
      total.imported += counters.imported
      total.created += counters.created
      total.skipped += counters.skipped
      sent += chunk.length
      if (progress) output.stderr.write(`\rImport : ${sent}/${good.length} contacts`)
    }
    if (progress) output.stderr.write("\n")
    const data = { object: "import", ...total, rows: good.length, invalid: bad.length, chunks: chunks.length }
    const left = bad.length ? `, ${bad.length} laissés de côté` : ""
    output.done(
      data,
      `${plural(good.length, "contact")} envoyés en ${plural(chunks.length, "lot")} : ${total.imported} importés dont ${total.created} nouveaux, ${total.skipped} ignorés par le serveur (adresse illisible)${left}.`,
    )
    return EXIT.ok
  }
}
