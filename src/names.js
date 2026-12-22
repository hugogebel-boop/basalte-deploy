// La CLI s'est appelée `basalte` jusqu'à la 0.21. Ses anciens noms marchent encore : le paquet npm `basalte` (même code,
// `scripts/legacy-package.js`), les variables BASALTE_*, `basalte.json`, `.basalte/` et `~/.config/basalte/auth.json`.
// Le nouveau nom gagne toujours.

const PREFIX = "HGDC_"
export const LEGACY_PREFIX = "BASALTE_"

/** Les variables lues par la CLI, sans leur préfixe. */
const VARIABLES = [
  "TOKEN",
  "TOKEN_FILE",
  "MAIL_TOKEN",
  "STATUS_TOKEN",
  "ANALYTICS_TOKEN",
  "DOCS_TOKEN",
  "API",
  "ORG",
  "PROJECT",
  "BRANCH",
  "DEBUG",
]

/** Les clés : leurs deux familles ne se mélangent pas, une ancienne ne complète jamais une nouvelle. */
const HOST_KEYS = ["TOKEN", "TOKEN_FILE"]

/**
 * L'environnement où chaque ancienne variable posée répond sous son nouveau nom. Une copie : `env` ne change pas.
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function withCurrentNames(env) {
  const named = { ...env }
  const ownHostKey = HOST_KEYS.some((name) => env[PREFIX + name])
  for (const name of VARIABLES) {
    const legacy = env[LEGACY_PREFIX + name]
    if (!legacy || env[PREFIX + name] || (ownHostKey && HOST_KEYS.includes(name))) continue
    named[PREFIX + name] = legacy
  }
  return named
}
