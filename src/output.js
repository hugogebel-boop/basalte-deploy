// Où et comment la CLI écrit. Texte : les messages sur stderr, la donnée utile (une adresse) sur stdout.
// JSON (`--json`) : stdout ne porte qu'un objet par commande, les messages restent sur stderr.

import { BasalteError, EXIT } from "./errors.js"

/** @typedef {{ write: (text: string) => unknown, isTTY?: boolean }} Stream */

export class Output {
  /**
   * @param {{ json: boolean, stdout: Stream, stderr: Stream, env: NodeJS.ProcessEnv }} options
   */
  constructor(options) {
    this.json = options.json
    this.stdout = options.stdout
    this.stderr = options.stderr
    // https://no-color.org : une valeur non vide coupe les couleurs.
    this.color = Boolean(options.stderr.isTTY) && !options.env.NO_COLOR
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
