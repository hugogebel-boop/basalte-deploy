// L'entrée standard : une clé (`login`), une valeur de variable (`env set`), une confirmation, le choix d'un projet
// (`link`). Hors terminal, aucune question : une action qui change la production ou efface demande `--yes`.

import { createInterface } from "node:readline/promises"

import { usageError } from "./errors.js"

/**
 * Tout ce qui arrive sur l'entrée standard, `maxBytes` au plus.
 * @param {NodeJS.ReadableStream} stdin
 * @param {number} maxBytes
 * @param {string} tooLong message de l'erreur d'usage au-delà
 */
export async function readStdin(stdin, maxBytes, tooLong) {
  /** @type {Buffer[]} */
  const chunks = []
  let size = 0
  for await (const chunk of stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += bytes.length
    if (size > maxBytes) throw usageError(tooLong)
    chunks.push(bytes)
  }
  return Buffer.concat(chunks).toString("utf8")
}

/** Option `--yes` des commandes qui changent la production ou effacent. */
export const YES = /** @type {import("./command.js").OptionSpec} */ ({
  type: "boolean",
  short: "y",
  description: "confirme sans question (obligatoire hors terminal)",
})

/**
 * Demande confirmation dans un terminal ; hors terminal ou en JSON, `--yes` est obligatoire.
 * @param {import("./command.js").Context} ctx
 * @param {import("./command.js").Values} values
 * @param {string} question
 * @param {string} name nom de la commande, pour le remède
 */
export async function confirm(ctx, values, question, name) {
  if (values.yes === true) return
  if (!canAsk(ctx))
    throw usageError(`${question} Confirme avec --yes : hors terminal, la CLI ne pose pas de question.`, `basalte ${name} … --yes`)
  const answer = await ask(ctx, `${question} [o/N] `)
  if (!/^(o|oui|y|yes)$/i.test(answer)) throw usageError("Abandon : rien n'a changé.", "Relance avec --yes pour confirmer.")
}

/** Une question est possible : terminal, et pas de JSON. @param {import("./command.js").Context} ctx */
export const canAsk = (ctx) => Boolean(ctx.stdin.isTTY) && !ctx.output.json

/**
 * Pose une question sur stderr et rend la réponse, sans les espaces autour. À n'appeler qu'après `canAsk`.
 * @param {import("./command.js").Context} ctx
 * @param {string} question
 */
export async function ask(ctx, question) {
  // La sortie de la CLI est process.stderr (`main.js`) : un flux en écriture.
  const output = /** @type {NodeJS.WritableStream} */ (/** @type {unknown} */ (ctx.output.stderr))
  const prompt = createInterface({ input: ctx.stdin, output })
  try {
    return (await prompt.question(question)).trim()
  } finally {
    prompt.close()
  }
}
