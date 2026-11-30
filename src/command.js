// La mère des commandes : elle porte le nom, le résumé, les options et les exemples, analyse et valide les
// arguments, et écrit l'aide. Une fille ne définit que `run`.

import { parseArgs } from "node:util"

import { usageError } from "./errors.js"

/**
 * @typedef {{ type: "string" | "boolean", description: string, short?: string, env?: string }} OptionSpec
 * @typedef {{ env: NodeJS.ProcessEnv, cwd: string, stdin: NodeJS.ReadableStream & { isTTY?: boolean },
 *   output: import("./output.js").Output }} Context
 * @typedef {Record<string, string | boolean | undefined>} Values
 */

/** Options de toutes les commandes. */
export const COMMON = /** @type {Record<string, OptionSpec>} */ ({
  json: { type: "boolean", description: "résultat en JSON sur stdout, un objet par commande" },
  help: { type: "boolean", short: "h", description: "affiche cette aide" },
})

/** Messages de `parseArgs`, en français ; l'argument fautif est repris de son message. */
const PARSE_ERRORS = /** @type {Record<string, string>} */ ({
  ERR_PARSE_ARGS_UNKNOWN_OPTION: "Option inconnue",
  ERR_PARSE_ARGS_INVALID_OPTION_VALUE: "Valeur manquante ou de trop pour l'option",
  ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL: "Argument inattendu",
})

/**
 * `parseArgs` strict ; toute erreur devient une erreur d'usage (code 2).
 * @param {string[]} args
 * @param {import("node:util").ParseArgsOptionsConfig} options
 * @param {string} [remedy]
 * @returns {Values}
 */
export function parseStrict(args, options, remedy) {
  try {
    // Aucune option n'est `multiple` : jamais de tableau.
    return /** @type {Values} */ (parseArgs({ args, options, strict: true, allowPositionals: false }).values)
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : ""
    const label = PARSE_ERRORS[code]
    const culprit = error instanceof Error ? /'([^']+)'/.exec(error.message)?.[1]?.split(" ")[0] : undefined
    throw usageError(label ? `${label} : ${culprit ?? "?"}.` : String(error), remedy)
  }
}

export class Command {
  /**
   * @param {{ name: string, summary: string, options?: Record<string, OptionSpec>, examples?: string[] }} spec
   */
  constructor(spec) {
    this.name = spec.name
    this.summary = spec.summary
    this.options = { ...spec.options, ...COMMON }
    this.examples = spec.examples ?? []
  }

  /**
   * Analyse les arguments. Une option inconnue, un argument en trop ou une valeur manquante : erreur d'usage.
   * @param {string[]} argv
   * @returns {Values}
   */
  parse(argv) {
    /** @type {import("node:util").ParseArgsOptionsConfig} */
    const options = {}
    for (const [name, spec] of Object.entries(this.options))
      options[name] = { type: spec.type, ...(spec.short ? { short: spec.short } : {}) }
    return parseStrict(argv, options, `Lance \`basalte ${this.name} --help\`.`)
  }

  /**
   * @param {Context} _ctx
   * @param {Values} _values
   * @returns {Promise<number>} code de sortie
   */
  async run(_ctx, _values) {
    throw new Error(`Commande ${this.name} sans run.`)
  }

  /** Description lisible par une machine (`--help --json`). */
  describe() {
    return {
      name: this.name,
      summary: this.summary,
      options: Object.entries(this.options).map(([name, spec]) => ({ name, ...spec })),
      examples: this.examples,
    }
  }

  helpText() {
    const lines = [`Utilisation : basalte ${this.name} [options]`, "", this.summary, "", "Options :"]
    for (const [name, spec] of Object.entries(this.options)) {
      const flag = `${spec.short ? `-${spec.short}, ` : ""}--${name}${spec.type === "string" ? " <valeur>" : ""}`
      lines.push(`  ${flag.padEnd(24)} ${spec.description}${spec.env ? ` (ou ${spec.env})` : ""}`)
    }
    if (this.examples.length) lines.push("", "Exemples :", ...this.examples.map((example) => `  ${example}`))
    return lines.join("\n")
  }
}
