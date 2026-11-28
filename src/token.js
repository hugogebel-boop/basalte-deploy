// Clé du projet : par un fichier (l'action, qui la garde hors de l'environnement), sinon par BASALTE_TOKEN (un poste).

import { readFileSync, rmSync } from "node:fs"

/**
 * Lit la clé. `BASALTE_TOKEN_FILE` d'abord : le fichier est retiré aussitôt lu, même vide ou illisible.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string | undefined}
 */
export function tokenOf(env) {
  const file = env.BASALTE_TOKEN_FILE
  if (!file) return env.BASALTE_TOKEN || undefined
  try {
    return readFileSync(file, "utf8").trim() || undefined
  } finally {
    rmSync(file, { force: true })
  }
}

/**
 * Lignes de sortie de GitHub Actions (`GITHUB_OUTPUT`). Une valeur sur plusieurs lignes écrirait une autre sortie :
 * refusée.
 * @param {Record<string, string>} values
 */
export function outputLines(values) {
  return Object.entries(values)
    .map(([key, value]) => {
      if (/[\r\n]/.test(value)) throw new Error(`Sortie ${key} refusée : elle tient sur plusieurs lignes.`)
      return `${key}=${value}\n`
    })
    .join("")
}
