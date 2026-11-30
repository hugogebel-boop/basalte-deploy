import { Command } from "../command.js"
import { usageError } from "../errors.js"
import { maskToken, removeToken, saveToken } from "../token.js"

/** Taille au-delà de laquelle l'entrée n'est pas une clé : on s'arrête de lire. */
const MAX_TOKEN_BYTES = 4096

/** @param {NodeJS.ReadableStream} stdin */
async function readAll(stdin) {
  let text = ""
  for await (const chunk of stdin) {
    text += chunk.toString()
    if (text.length > MAX_TOKEN_BYTES) throw usageError("L'entrée est trop longue pour une clé.")
  }
  return text.trim()
}

export class LoginCommand extends Command {
  constructor() {
    super({
      name: "login",
      summary: "Enregistre une clé, lue sur l'entrée standard, dans ~/.config/basalte/auth.json (lisible par toi seul).",
      options: { "token-stdin": { type: "boolean", description: "lit la clé sur l'entrée standard (seule voie pour l'instant)" } },
      examples: ["basalte login --token-stdin < cle.txt", "doppler secrets get BASALTE_TOKEN --plain | basalte login --token-stdin"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    if (!values["token-stdin"]) throw usageError("Passe la clé par l'entrée standard : `basalte login --token-stdin`.")
    if (ctx.stdin.isTTY && !ctx.output.json) ctx.output.info("Colle la clé, puis Entrée et Ctrl-D (Ctrl-Z sous Windows).")
    const token = await readAll(ctx.stdin)
    if (!token || /\s/.test(token)) throw usageError("Aucune clé valable sur l'entrée standard.")
    const file = saveToken(ctx.env, token)
    const key = maskToken(token)
    ctx.output.done({ key, file }, `Clé ${key} enregistrée dans ${file}.`)
    return 0
  }
}

export class LogoutCommand extends Command {
  constructor() {
    super({ name: "logout", summary: "Retire la clé enregistrée par `basalte login`.", examples: ["basalte logout"] })
  }

  /** @param {import("../command.js").Context} ctx */
  async run(ctx) {
    const removed = removeToken(ctx.env)
    const still = ctx.env.BASALTE_TOKEN ? " BASALTE_TOKEN reste posée dans l'environnement." : ""
    ctx.output.done({ removed },`${removed ? "Clé retirée." : "Aucune clé enregistrée."}${still}`)
    return 0
  }
}
