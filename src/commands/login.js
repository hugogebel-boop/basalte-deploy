import { DEFAULT_API } from "../api.js"
import { Command, stringOf } from "../command.js"
import { deviceLogin, openBrowser, revokeKey } from "../device.js"
import { usageError } from "../errors.js"
import { readStdin } from "../stdin.js"
import { maskToken, removeToken, savedKey, saveToken } from "../token.js"

/** Taille au-delà de laquelle l'entrée n'est pas une clé : on s'arrête de lire. */
const MAX_TOKEN_BYTES = 4096

export class LoginCommand extends Command {
  constructor() {
    super({
      name: "login",
      effect: "write",
      summary:
        "Se connecte : affiche un code à valider dans l'application, puis enregistre la clé d'API reçue dans ~/.config/basalte/auth.json (lisible par toi seul). Hors terminal : --token-stdin.",
      options: {
        "token-stdin": { type: "boolean", description: "lit une clé existante sur l'entrée standard, au lieu de la validation dans l'application" },
        "no-browser": { type: "boolean", description: "n'ouvre pas le navigateur, affiche seulement l'adresse et le code" },
        api: { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API" },
      },
      examples: ["basalte login", "basalte login --no-browser", "doppler secrets get BASALTE_TOKEN --plain | basalte login --token-stdin"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    if (!values["token-stdin"]) return await this.device(ctx, values)
    if (ctx.stdin.isTTY && !ctx.output.json) ctx.output.info("Colle la clé, puis Entrée et Ctrl-D (Ctrl-Z sous Windows).")
    const token = (await readStdin(ctx.stdin, MAX_TOKEN_BYTES, "L'entrée est trop longue pour une clé.")).trim()
    if (!token || /\s/.test(token)) throw usageError("Aucune clé valable sur l'entrée standard.")
    const file = saveToken(ctx.env, token)
    const key = maskToken(token)
    ctx.output.done({ key, file }, `Clé ${key} enregistrée dans ${file}.`)
    return 0
  }

  /**
   * Connexion par appareil. Seulement dans un terminal : sans personne pour lire le code, la CLI attendrait dix
   * minutes pour rien.
   * @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values
   */
  async device(ctx, values) {
    const { output, env } = ctx
    if (!ctx.stdin.isTTY || !output.stderr.isTTY)
      throw usageError(
        "Hors terminal, la connexion par l'application est impossible.",
        "Passe une clé par l'entrée standard (`basalte login --token-stdin`) ou par BASALTE_TOKEN.",
      )
    const api = stringOf(values.api) ?? env.BASALTE_API ?? DEFAULT_API
    const grant = await deviceLogin({
      api,
      trace: output.trace,
      onCode: (start) => {
        const page = start.verification_uri_complete ?? start.verification_uri
        output.info(`Ouvre ${start.verification_uri} et saisis le code ${output.paint("1", start.user_code)}.`)
        output.info(`Le code vaut ${Math.round(start.expires_in / 60)} minutes. Ne valide que si tu viens de lancer cette commande.`)
        if (!values["no-browser"] && openBrowser(page)) output.info("Navigateur ouvert. En attente de la validation…")
        else output.info("En attente de la validation…")
      },
    })
    const file = saveToken(env, grant.token, grant.module || undefined)
    const key = maskToken(grant.token)
    const module = grant.module ? ` ${grant.module}` : ""
    // L'organisation est dite : une clé validée dans une autre organisation que prévu se voit tout de suite.
    const where = grant.organizationName ? ` de l'organisation ${grant.organizationName}` : ""
    output.done(
      { key, file, module: grant.module || null, organization: grant.organizationName ?? null },
      `Connecté. Clé${module} ${key}${where} enregistrée dans ${file}.`,
    )
    return 0
  }
}

/** Nom affiché du module d'une clé, pour dire où la révoquer. */
const MODULE_NAMES = /** @type {Record<string, string>} */ ({ host: "Déploiements", mail: "E-mails", status: "Surveillance" })

export class LogoutCommand extends Command {
  constructor() {
    super({
      name: "logout",
      summary:
        "Révoque la clé enregistrée par `basalte login` et la retire de ce poste. Une clé de BASALTE_TOKEN n'est jamais révoquée.",
      options: { api: { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API" } },
      examples: ["basalte logout"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { output, env } = ctx
    const saved = savedKey(env)
    // La clé est révoquée avant d'être retirée : une fois le fichier parti, plus rien ne la désigne.
    const outcome = saved?.token
      ? await revokeKey({ api: stringOf(values.api) ?? env.BASALTE_API ?? DEFAULT_API, token: saved.token, trace: output.trace })
      : undefined
    const removed = removeToken(env)
    const revoked = outcome === "revoked" || outcome === "invalid"
    const still = env.BASALTE_TOKEN ? " BASALTE_TOKEN reste posée dans l'environnement." : ""
    const data = { removed, revoked }
    if (outcome === "unknown") {
      const where = `app.hgdc.ch, page « Clés d'API » du module ${MODULE_NAMES[saved?.module ?? ""] ?? "de la clé"}`
      const message = `Clé retirée de ce poste, mais toujours active : l'API n'a pas pu la révoquer. Révoque-la dans l'application (${where}).${still}`
      if (output.json) output.result(data)
      else output.info(output.paint("33", message))
      return 0
    }
    const message =
      outcome === "revoked"
        ? "Clé révoquée et retirée de ce poste."
        : outcome === "invalid"
          ? "La clé n'était déjà plus valable. Retirée de ce poste."
          : removed
            ? "Fichier de clé retiré, sans clé lisible."
            : "Aucune clé enregistrée."
    output.done(data, `${message}${still}`)
    return 0
  }
}
