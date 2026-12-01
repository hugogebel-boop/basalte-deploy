import { DEFAULT_API } from "../api.js"
import { Command, stringOf } from "../command.js"
import { deviceLogin, openBrowser, revokeKey } from "../device.js"
import { BasalteError, EXIT, usageError } from "../errors.js"
import { readStdin } from "../stdin.js"
import { fetchMe } from "../me.js"
import { isPersonal, KEY_MODULES, maskToken, removeToken, saveAuth, savedKey, saveToken } from "../token.js"

/** Taille au-delà de laquelle l'entrée n'est pas une clé : on s'arrête de lire. */
const MAX_TOKEN_BYTES = 4096

export class LoginCommand extends Command {
  constructor() {
    super({
      name: "login",
      effect: "write",
      summary:
        "Se connecte : affiche un code à valider dans l'application, puis enregistre un jeton personnel, valable dans toutes tes organisations (90 jours renouvelés à l'usage), dans ~/.config/basalte/auth.json (lisible par toi seul). Avec --module, une clé d'un seul module et d'une seule organisation (pour la CI). Hors terminal : --token-stdin.",
      options: {
        module: {
          type: "string",
          description: `une clé d'un seul module au lieu du jeton personnel : ${Object.keys(KEY_MODULES).join(", ")} ; une clé reçue d'un autre module est révoquée, rien n'est enregistré`,
        },
        "token-stdin": { type: "boolean", description: "lit une clé existante sur l'entrée standard, au lieu de la validation dans l'application" },
        "no-browser": { type: "boolean", description: "n'ouvre pas le navigateur, affiche seulement l'adresse et le code" },
        api: { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API" },
      },
      examples: [
        "basalte login",
        "basalte login --module analytics   # clé d'un module, pour la CI",
        "basalte login --no-browser",
        "doppler secrets get BASALTE_TOKEN --plain | basalte login --token-stdin",
        "doppler secrets get BASALTE_DOCS_TOKEN --plain | basalte login --token-stdin --module docs",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const module = stringOf(values.module)
    if (module !== undefined && !Object.hasOwn(KEY_MODULES, module))
      throw usageError(`Module inconnu : ${module}.`, `Donne --module ${Object.keys(KEY_MODULES).join(", ")}.`)
    if (!values["token-stdin"]) return await this.device(ctx, values, module)
    if (ctx.stdin.isTTY && !ctx.output.json) ctx.output.info("Colle la clé, puis Entrée et Ctrl-D (Ctrl-Z sous Windows).")
    const token = (await readStdin(ctx.stdin, MAX_TOKEN_BYTES, "L'entrée est trop longue pour une clé.")).trim()
    if (!token || /\s/.test(token)) throw usageError("Aucune clé valable sur l'entrée standard.")
    // Sans --module, la clé n'a pas de module noté : elle sert à toute commande, comme avant la 0.12.0.
    const file = saveToken(ctx.env, token, module)
    const key = maskToken(token)
    ctx.output.done({ key, file, ...(module ? { module } : {}) }, `Clé ${key} enregistrée dans ${file}.`)
    return 0
  }

  /**
   * Connexion par appareil. Seulement dans un terminal : sans personne pour lire le code, la CLI attendrait dix
   * minutes pour rien.
   * Le module se choisit dans l'application : `--module` le rappelle, puis vérifie la clé reçue.
   * @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values @param {string} [expected]
   */
  async device(ctx, values, expected) {
    const { output, env } = ctx
    if (!ctx.stdin.isTTY || !output.stderr.isTTY)
      throw usageError(
        "Hors terminal, la connexion par l'application est impossible.",
        "Passe une clé par l'entrée standard (`basalte login --token-stdin`) ou par BASALTE_TOKEN.",
      )
    const api = stringOf(values.api) ?? env.BASALTE_API ?? DEFAULT_API
    const grant = await deviceLogin({
      api,
      personal: !expected,
      trace: output.trace,
      onCode: (start) => {
        const complete = start.verification_uri_complete ?? start.verification_uri
        // La page propose la clé d'un module avec `mode=cle`, sinon le jeton personnel.
        const page = expected ? `${complete}${complete.includes("?") ? "&" : "?"}mode=cle` : complete
        output.info(`Ouvre ${start.verification_uri} et saisis le code ${output.paint("1", start.user_code)}.`)
        output.info(`Le code vaut ${Math.round(start.expires_in / 60)} minutes. Ne valide que si tu viens de lancer cette commande.`)
        if (expected) output.info(`Dans l'application, choisis le module ${KEY_MODULES[expected]}.`)
        if (!values["no-browser"] && openBrowser(page)) output.info("Navigateur ouvert. En attente de la validation…")
        else output.info("En attente de la validation…")
      },
    })
    if (!expected && isPersonal(grant.token)) return await this.personal(ctx, api, grant.token)
    if (expected && grant.module !== expected) {
      // La clé d'un autre module ne reste ni sur le poste ni active : elle n'a été demandée pour rien d'autre.
      const outcome = await revokeKey({ api, token: grant.token, trace: output.trace })
      const received = KEY_MODULES[grant.module] ?? "sans module"
      throw new BasalteError(
        "wrong_module",
        `Clé reçue pour ${received}, pas pour ${KEY_MODULES[expected]} : rien n'est enregistré${outcome === "unknown" ? ", et la clé n'a pas pu être révoquée (révoque-la dans l'application)" : ", la clé est révoquée"}.`,
        { remedy: `Relance \`basalte login --module ${expected}\` et choisis le module ${KEY_MODULES[expected]}.`, exit: EXIT.auth },
      )
    }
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

  /**
   * Jeton personnel reçu : enregistré, puis l'organisation par défaut posée s'il n'y en a qu'une où la personne est admin.
   * @param {import("../command.js").Context} ctx @param {string} api @param {string} token
   */
  async personal(ctx, api, token) {
    const { output, env } = ctx
    const me = await fetchMe({ api, token, trace: output.trace })
    const admin = me.organizations.filter((org) => org.admin)
    const only = admin.length === 1 ? admin[0]?.slug : undefined
    const file = saveAuth(env, { token, ...(only ? { organization: only } : {}) })
    const key = maskToken(token)
    const where = only
      ? `Organisation par défaut : ${only}.`
      : `${admin.length} organisations où tu es admin. Choisis celle par défaut : \`basalte switch <slug>\` (liste : \`basalte orgs\`).`
    output.done(
      { key, file, kind: "personal", user: me.user.name, organizations: admin.map((org) => org.slug), organization: only ?? null },
      `Connecté en tant que ${me.user.name}. Jeton personnel ${key} enregistré dans ${file}.\n${where}`,
    )
    return 0
  }
}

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
    const personal = Boolean(saved?.token && isPersonal(saved.token))
    if (outcome === "unknown") {
      const where = personal
        ? "app.hgdc.ch, ton compte, page Appareils, carte « CLI connectées »"
        : `app.hgdc.ch, page « Clés d'API » du module ${KEY_MODULES[saved?.module ?? ""] ?? "de la clé"}`
      const message = `Clé retirée de ce poste, mais toujours active : l'API n'a pas pu la révoquer. Révoque-la dans l'application (${where}).${still}`
      if (output.json) output.result(data)
      else output.info(output.paint("33", message))
      return 0
    }
    const message =
      outcome === "revoked"
        ? personal
          ? "Jeton personnel révoqué dans toutes tes organisations, et retiré de ce poste."
          : "Clé révoquée et retirée de ce poste."
        : outcome === "invalid"
          ? "La clé n'était déjà plus valable. Retirée de ce poste."
          : removed
            ? "Fichier de clé retiré, sans clé lisible."
            : "Aucune clé enregistrée."
    output.done(data, `${message}${still}`)
    return 0
  }
}
