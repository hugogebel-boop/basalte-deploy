// La mère des commandes : elle porte le nom, le résumé, les arguments, les options et les exemples, analyse et valide
// la ligne de commande, et écrit l'aide. Une fille ne définit que `run`.

import { parseArgs } from "node:util"

import { usageError } from "./errors.js"

/**
 * @typedef {{ type: "string" | "boolean", description: string, short?: string, env?: string, multiple?: boolean,
 *   mcp?: false }} OptionSpec `mcp: false` : absente des outils de `basalte mcp` (lit un fichier du poste, change
 *   l'adresse où part la clé, ou ne finit pas)
 * @typedef {"read" | "write" | "destructive"} Effect ce que la commande change : rien, quelque chose, ou ce qui ne se
 *   rattrape pas (la production, une valeur écrasée ou effacée)
 * @typedef {{ name: string, description: string }} ArgSpec
 * @typedef {{ env: NodeJS.ProcessEnv, cwd: string, stdin: NodeJS.ReadableStream & { isTTY?: boolean },
 *   output: import("./output.js").Output }} Context
 * @typedef {Record<string, string | string[] | boolean | undefined>} Values
 */

/** Options de toutes les commandes. */
export const COMMON = /** @type {Record<string, OptionSpec>} */ ({
  json: { type: "boolean", description: "résultat en JSON sur stdout, un objet par commande" },
  help: { type: "boolean", short: "h", description: "affiche cette aide" },
  debug: {
    type: "boolean",
    description: "écrit chaque appel HTTP sur stderr (méthode, chemin, statut, durée), sans clé ni corps",
    env: "BASALTE_DEBUG",
  },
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
 * @param {boolean} [allowPositionals]
 * @returns {{ values: Values, positionals: string[] }}
 */
export function parseStrict(args, options, remedy, allowPositionals = false) {
  try {
    const { values, positionals } = parseArgs({ args, options, strict: true, allowPositionals })
    return { values: /** @type {Values} */ (values), positionals }
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : ""
    const label = PARSE_ERRORS[code]
    const culprit = error instanceof Error ? /'([^']+)'/.exec(error.message)?.[1]?.split(" ")[0] : undefined
    throw usageError(label ? `${label} : ${culprit ?? "?"}.` : String(error), remedy)
  }
}

/** Une option texte, ou `undefined`. @param {Values[string]} value */
export const stringOf = (value) => (typeof value === "string" ? value : undefined)

export class Command {
  /**
   * @param {{ name: string, summary: string, effect?: Effect, args?: ArgSpec[], options?: Record<string, OptionSpec>,
   *   examples?: string[] }} spec
   */
  constructor(spec) {
    this.name = spec.name
    this.summary = spec.summary
    /** @type {Effect} */
    this.effect = spec.effect ?? "write"
    this.args = spec.args ?? []
    this.options = { ...spec.options, ...COMMON }
    this.examples = spec.examples ?? []
  }

  /**
   * Analyse les arguments. Une option inconnue, un argument en trop ou manquant, une valeur manquante : erreur
   * d'usage. Les arguments positionnels arrivent dans les valeurs sous leur nom (`id`).
   * @param {string[]} argv
   * @returns {Values}
   */
  parse(argv) {
    /** @type {import("node:util").ParseArgsOptionsConfig} */
    const options = {}
    for (const [name, spec] of Object.entries(this.options))
      options[name] = { type: spec.type, ...(spec.short ? { short: spec.short } : {}), ...(spec.multiple ? { multiple: true } : {}) }
    const remedy = `Lance \`basalte ${this.name} --help\`.`
    const { values, positionals } = parseStrict(argv, options, remedy, this.args.length > 0)
    if (values.help) return values
    if (positionals.length !== this.args.length)
      throw usageError(`Arguments attendus : ${this.usageArgs().trim()} (reçus : ${positionals.length}).`, remedy)
    this.args.forEach((arg, index) => (values[arg.name] = positionals[index]))
    return values
  }

  /**
   * @param {Context} _ctx
   * @param {Values} _values
   * @returns {Promise<number>} code de sortie
   */
  async run(_ctx, _values) {
    throw new Error(`Commande ${this.name} sans run.`)
  }

  /**
   * La valeur d'une option obligatoire, ou une erreur d'usage (code 2).
   * @param {Values} values
   * @param {string} name
   */
  need(values, name) {
    return this.needAll(values, name)[0] ?? ""
  }

  /**
   * Les valeurs d'une option obligatoire, répétable ou non, ou une erreur d'usage (code 2).
   * @param {Values} values
   * @param {string} name
   * @returns {string[]}
   */
  needAll(values, name) {
    const value = values[name]
    const all = (Array.isArray(value) ? value : [value]).filter((item) => typeof item === "string" && item !== "")
    if (all.length) return /** @type {string[]} */ (all)
    throw usageError(`Option manquante : --${name}.`, `Lance \`basalte ${this.name} --help\`.`)
  }

  /**
   * Le corps d'une mise à jour, ou une erreur d'usage (code 2) s'il est vide.
   * @template {Record<string, unknown>} T
   * @param {T} body
   * @returns {T}
   */
  changes(body) {
    if (!Object.keys(body).length) throw usageError("Rien à changer : donne au moins une option.", `Lance \`basalte ${this.name} --help\`.`)
    return body
  }

  usageArgs() {
    return this.args.map((arg) => ` <${arg.name}>`).join("")
  }

  /** Description lisible par une machine (`--help --json`). */
  describe() {
    return {
      name: this.name,
      summary: this.summary,
      effect: this.effect,
      args: this.args,
      options: Object.entries(this.options).map(([name, spec]) => ({ name, ...spec })),
      examples: this.examples,
    }
  }

  helpText() {
    const lines = [`Utilisation : basalte ${this.name}${this.usageArgs()} [options]`, "", this.summary, ""]
    if (this.args.length) lines.push("Arguments :", ...this.args.map((arg) => `  ${`<${arg.name}>`.padEnd(24)} ${arg.description}`), "")
    lines.push("Options :")
    for (const [name, spec] of Object.entries(this.options)) {
      const value = spec.type === "string" ? ` <valeur>${spec.multiple ? "…" : ""}` : ""
      const flag = `${spec.short ? `-${spec.short}, ` : ""}--${name}${value}`
      lines.push(`  ${flag.padEnd(24)} ${spec.description}${spec.env ? ` (ou ${spec.env})` : ""}`)
    }
    if (this.examples.length) lines.push("", "Exemples :", ...this.examples.map((example) => `  ${example}`))
    return lines.join("\n")
  }
}
