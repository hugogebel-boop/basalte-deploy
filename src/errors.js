// Une erreur que la CLI sait expliquer : un code stable, un message, ce qu'il faut faire, et le code de sortie.

/** Codes de sortie, documentés dans l'aide et le README. */
export const EXIT = /** @type {const} */ ({
  ok: 0,
  error: 1,
  usage: 2,
  auth: 3,
  notFound: 4,
  refused: 5,
  network: 6,
})

/** @typedef {typeof EXIT[keyof typeof EXIT]} ExitCode */

export const EXIT_HELP = [
  [EXIT.ok, "succès"],
  [EXIT.error, "erreur (build raté, déploiement en erreur ou annulé)"],
  [EXIT.usage, "usage : commande ou option inconnue, valeur manquante"],
  [EXIT.auth, "authentification : clé absente ou refusée"],
  [EXIT.notFound, "introuvable : identifiant inconnu (projet, déploiement, domaine, clé, e-mail, contact, campagne, webhook, moniteur, incident, site, doc, facture, contrat, fichier)"],
  [EXIT.refused, "refus de l'API : validation, conflit"],
  [EXIT.network, "réseau ou serveur : l'API ne répond pas, erreur 5xx, limite de débit (429, voir Retry-After)"],
]

export class BasalteError extends Error {
  /**
   * @param {string} code identifiant stable, lisible par une machine
   * @param {string} message en français, sans secret
   * @param {{ remedy?: string, exit?: ExitCode }} [more]
   */
  constructor(code, message, more = {}) {
    super(message)
    this.name = "BasalteError"
    /** @type {string | undefined} */
    this.code = code
    this.remedy = more.remedy
    /** @type {ExitCode} */
    this.exit = more.exit ?? EXIT.error
  }
}

/** @param {string} message @param {string} [remedy] */
export const usageError = (message, remedy = "Lance `basalte --help`.") =>
  new BasalteError("usage", message, { remedy, exit: EXIT.usage })
