// La clé, de trois sources dans cet ordre : un fichier passé par l'action (BASALTE_TOKEN_FILE), la variable
// BASALTE_TOKEN, le fichier écrit par `basalte login`. Jamais en option : une option se lit dans la liste des processus.

import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

import { BasalteError, EXIT } from "./errors.js"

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
 * Fichier de la connexion : `$XDG_CONFIG_HOME/basalte/auth.json`, sinon `~/.config/basalte/auth.json`.
 * @param {NodeJS.ProcessEnv} env
 */
export const authFile = (env) => join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "basalte", "auth.json")

/**
 * La clé et d'où elle vient, ou `undefined`. Avec un module (`mail`), sa variable propre passe avant les autres
 * sources : une clé d'E-mails ne vaut pas pour Déploiements.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} [product]
 * @returns {{ token: string, source: string } | undefined}
 */
export function findToken(env, product) {
  const own = product ? `BASALTE_${product.toUpperCase()}_TOKEN` : undefined
  if (own && env[own]) return { token: /** @type {string} */ (env[own]), source: own }
  const fromEnv = tokenOf(env)
  if (fromEnv) return { token: fromEnv, source: env.BASALTE_TOKEN_FILE ? "BASALTE_TOKEN_FILE" : "BASALTE_TOKEN" }
  if (env.BASALTE_TOKEN_FILE) return undefined // l'action a donné un fichier vide : ne pas chercher ailleurs
  const saved = savedKey(env)
  // Un jeton personnel sert pour tous les modules, dans l'organisation choisie (`organizationFor`).
  if (saved?.token && isPersonal(saved.token)) return { token: saved.token, source: authFile(env) }
  // Une clé reçue par `basalte login` dit son module : elle ne sert pas pour un autre.
  // Sans module demandé, la commande est de Déploiements.
  if (!saved?.token || (saved.module && saved.module !== (product ?? "host"))) return undefined
  return { token: saved.token, source: authFile(env) }
}

/**
 * Ce que `basalte login` a enregistré : la clé et son module, chacun s'il est lisible. `undefined` sans fichier.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ token?: string, module?: string, organization?: string } | undefined}
 */
export function savedKey(env) {
  /** @type {unknown} */
  let saved
  try {
    saved = JSON.parse(readFileSync(authFile(env), "utf8"))
  } catch {
    return undefined
  }
  const record = saved && typeof saved === "object" ? /** @type {Record<string, unknown>} */ (saved) : {}
  const text = (/** @type {unknown} */ value) => (typeof value === "string" && value ? value : undefined)
  const token = text(record.token)
  const module = text(record.module)
  const organization = text(record.organization)
  return { ...(token ? { token } : {}), ...(module ? { module } : {}), ...(organization ? { organization } : {}) }
}

/**
 * Les modules qui ont des clés, dans l'ordre où `org` et `billing` les essaient, avec leur nom affiché.
 * @type {Record<string, string>}
 */
export const KEY_MODULES = { host: "Déploiements", mail: "E-mails", status: "Surveillance", analytics: "Statistiques", docs: "Documentation" }

/** La variable propre d'un module : BASALTE_TOKEN pour Déploiements. @param {string} module */
export const tokenVariable = (module) => (module === "host" ? "BASALTE_TOKEN" : `BASALTE_${module.toUpperCase()}_TOKEN`)

/**
 * Une clé par module trouvé, dans l'ordre de `KEY_MODULES` : la variable du module (BASALTE_TOKEN_FILE puis
 * BASALTE_TOKEN pour Déploiements), sinon la clé de `basalte login` si elle est de ce module (sans module noté : de
 * Déploiements). Contrairement à `findToken`, BASALTE_TOKEN ne sert pas de repli aux autres modules.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ module: string, token: string, source: string }[]}
 */
export function keysByModule(env) {
  const fromFile = Boolean(env.BASALTE_TOKEN_FILE)
  const host = tokenOf(env)
  const saved = savedKey(env)
  // Un jeton personnel lit l'organisation et la facturation de toute organisation dont la personne est admin.
  if (!host && saved?.token && isPersonal(saved.token)) return [{ module: "host", token: saved.token, source: authFile(env) }]
  return Object.keys(KEY_MODULES).flatMap((module) => {
    const own = module === "host" ? host : env[tokenVariable(module)]
    if (own) return [{ module, token: own, source: module === "host" && fromFile ? "BASALTE_TOKEN_FILE" : tokenVariable(module) }]
    if (saved?.token && (saved.module ?? "host") === module) return [{ module, token: saved.token, source: authFile(env) }]
    return []
  })
}

/** La clé, ou une erreur d'authentification (code 3). @param {NodeJS.ProcessEnv} env @param {string} [product] */
export function requireToken(env, product) {
  const found = findToken(env, product)
  if (found) return found
  throw missingKey(env, product)
}

/** L'erreur d'une clé absente (code 3), avec la variable à poser. @param {NodeJS.ProcessEnv} env @param {string} [product] */
export function missingKey(env, product) {
  const variable = product ? `BASALTE_${product.toUpperCase()}_TOKEN ou BASALTE_TOKEN` : "BASALTE_TOKEN"
  const other = savedKey(env)?.module
  const message = other ? `La clé enregistrée est une clé ${other}, pas ${product ?? "host"}.` : "Aucune clé trouvée."
  return new BasalteError("auth_missing", message, {
    remedy: `Pose la clé dans ${variable}, ou connecte-toi : \`basalte login --module ${product ?? "host"}\`.`,
    exit: EXIT.auth,
  })
}

/**
 * Écrit la clé, lisible par son seul propriétaire (dossier 700, fichier 600), avec son module quand on le connaît.
 * Sous Windows, Node ne règle que la lecture seule : le fichier hérite des droits du dossier de l'utilisateur (README).
 * @param {NodeJS.ProcessEnv} env
 * @param {string} token
 * @param {string} [module]
 */
export function saveToken(env, token, module) {
  return saveAuth(env, module ? { token, module } : { token })
}

/**
 * Écrit l'enregistrement de la connexion tel quel (dossier 700, fichier 600).
 * @param {NodeJS.ProcessEnv} env
 * @param {{ token: string, module?: string, organization?: string }} record
 */
export function saveAuth(env, record) {
  const file = authFile(env)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 })
  chmodSync(file, 0o600) // un fichier déjà là garde ses droits à l'écriture
  return file
}

/** Rend `true` si un fichier a été retiré. @param {NodeJS.ProcessEnv} env */
export function removeToken(env) {
  const file = authFile(env)
  try {
    rmSync(file)
    return true
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false
    throw error
  }
}

/**
 * La clé masquée : son préfixe de type (`hgdc_host_`) et ses quatre derniers caractères, jamais plus.
 * @param {string} token
 */
export function maskToken(token) {
  const prefix = /^[a-z]+(?:_[a-z]+)*_/.exec(token)?.[0] ?? ""
  return token.length - prefix.length >= 12 ? `${prefix}…${token.slice(-4)}` : `${prefix}…`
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

/** Préfixe d'un jeton personnel (`basalte login` sans `--module`) : toutes les organisations de la personne. */
export const PERSONAL_PREFIX = "hgdc_pat_"

/** @param {string} token */
export const isPersonal = (token) => token.startsWith(PERSONAL_PREFIX)

/**
 * L'organisation d'un jeton personnel : `--org`, sinon BASALTE_ORG, sinon celle du lien du dossier (`basalte link`),
 * sinon celle choisie par `basalte switch`. Le jeton n'agit que là où la personne est admin : une organisation lue
 * dans un fichier du dossier ne lui ouvre rien de plus.
 * @param {NodeJS.ProcessEnv} env
 * @param {string | undefined} option
 * @param {string} [linked] l'organisation du lien du dossier
 */
export function organizationFor(env, option, linked) {
  return option || env.BASALTE_ORG || linked || savedKey(env)?.organization || undefined
}

/** L'erreur d'un jeton personnel sans organisation choisie (code 2). */
export const noOrganization = () =>
  new BasalteError("organization_missing", "Ton jeton personnel vaut pour toutes tes organisations : choisis-en une.", {
    remedy: "Ajoute --org <slug>, pose BASALTE_ORG, ou choisis-la une fois : `basalte switch <slug>` (liste : `basalte orgs`).",
    exit: EXIT.usage,
  })
