// Où et comment la CLI écrit. Texte : les messages sur stderr, la donnée utile (une adresse) sur stdout.
// JSON (`--json`) : stdout ne porte qu'un objet par commande, les messages restent sur stderr.

import { BasalteError, EXIT } from "./errors.js"

/** @typedef {{ write: (text: string) => unknown, isTTY?: boolean }} Stream */
/** @typedef {{ write: (chunk: string | Uint8Array) => unknown, isTTY?: boolean }} OutStream stdout : texte, ou octets d'un fichier */

/**
 * Des lignes en colonnes alignées, deux espaces entre elles, sans espace final.
 * @param {string[][]} rows
 */
export function align(rows) {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? "").length)))
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ").trimEnd())
}

export class Output {
  /**
   * @param {{ json: boolean, debug?: boolean, stdout: OutStream, stderr: Stream, env: NodeJS.ProcessEnv }} options
   */
  constructor(options) {
    this.json = options.json
    this.stdout = options.stdout
    this.stderr = options.stderr
    // https://no-color.org : une valeur non vide coupe les couleurs.
    this.color = Boolean(options.stderr.isTTY) && !options.env.NO_COLOR
    // BASALTE_DEBUG=1 (toute valeur sauf vide et 0) vaut --debug, aussi pour les outils de `basalte mcp`.
    this.debug = Boolean(options.debug) || Boolean(options.env.BASALTE_DEBUG && options.env.BASALTE_DEBUG !== "0")
    /**
     * Une ligne de `--debug` sur stderr, rien sans `--debug`. Une fonction fléchée : elle se passe telle quelle à un
     * client HTTP. L'appelant n'y met ni clé ni corps (`traceLine` d'api.js).
     * @param {string} line
     */
    this.trace = (line) => {
      if (this.debug) this.stderr.write(`[debug] ${line}\n`)
    }
  }

  /** @param {string} code @param {string} text */
  paint(code, text) {
    return this.color ? `\x1b[${code}m${text}\x1b[0m` : text
  }

  /** Un message d'avancement, toujours sur stderr. @param {string} line */
  info(line) {
    this.stderr.write(`${line}\n`)
  }

  /**
   * Le résultat de la commande. En texte, seul `text` va sur stdout (rien si absent).
   * @param {Record<string, unknown>} data
   * @param {string} [text]
   */
  result(data, text) {
    if (this.json) this.stdout.write(`${JSON.stringify({ ok: true, ...data })}\n`)
    else if (text !== undefined) this.stdout.write(`${text}\n`)
  }

  /**
   * Une page d'une liste. JSON : l'objet de l'API tel quel. Texte : une ligne par élément, colonnes alignées, sur
   * stdout ; l'option qui donne la page suivante, sur stderr.
   * @param {{ data: unknown[], has_more?: boolean, next_cursor?: string | null }} page
   * @param {string[][]} rows
   * @param {string} nextFlag `--after` ou `--cursor`
   */
  list(page, rows, nextFlag) {
    if (this.json) return this.result(page)
    if (!rows.length) return this.info("Aucun élément.")
    this.stdout.write(`${align(rows).join("\n")}\n`)
    if (page.has_more && page.next_cursor) this.info(`Page suivante : ${nextFlag} ${page.next_cursor}`)
  }

  /**
   * Une ressource. JSON : l'objet de l'API tel quel. Texte : une ligne « libellé : valeur » par champ, alignées, sur
   * stdout ; une valeur absente (null, vide, liste vide) ne fait pas de ligne. `more` suit après une ligne vide (un corps, une liste).
   * @param {Record<string, unknown>} data
   * @param {[string, unknown][]} pairs
   * @param {string[]} [more]
   */
  fields(data, pairs, more = []) {
    const shown = pairs.filter(([, value]) => value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && !value.length))
    const width = Math.max(...shown.map(([label]) => label.length))
    const lines = shown.map(([label, value]) => `${label.padEnd(width)} : ${Array.isArray(value) ? value.join(", ") : String(value)}`)
    this.result(data, [...lines, ...(more.length ? ["", ...more] : [])].join("\n"))
  }

  /**
   * Le résultat d'une commande sans donnée à rendre : en texte, une phrase sur stderr.
   * @param {Record<string, unknown>} data
   * @param {string} message
   */
  done(data, message) {
    if (this.json) this.result(data)
    else this.info(this.paint("32", message))
  }

  /**
   * Écrit l'erreur et rend le code de sortie.
   * @param {unknown} error
   * @returns {number}
   */
  error(error) {
    const known = error instanceof BasalteError
    const message = error instanceof Error ? error.message : String(error)
    const exit = known ? error.exit : EXIT.error
    const remedy = known ? error.remedy : undefined
    if (this.json) {
      const code = known ? error.code : "error"
      this.stdout.write(`${JSON.stringify({ ok: false, error: { code, message, remedy, exit } })}\n`)
    } else {
      this.stderr.write(`${this.paint("31", "Erreur :")} ${message}\n`)
      if (remedy) this.stderr.write(`${remedy}\n`)
    }
    return exit
  }
}
