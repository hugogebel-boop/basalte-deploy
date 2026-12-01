// Lecture des options qui deviennent un champ de corps : nombre entier, paires `clé=valeur`, fichier JSON ou HTML,
// interrupteur à deux sens. Toute valeur illisible est une erreur d'usage (code 2), avant tout appel réseau.

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { stringOf } from "./command.js"
import { usageError } from "./errors.js"

/** @typedef {import("./command.js").Values} Values */

/**
 * Un entier, ou `undefined` sans l'option.
 * @param {Values} values
 * @param {string} name
 */
export function intOf(values, name) {
  const raw = stringOf(values[name])
  if (raw === undefined) return undefined
  const number = Number(raw)
  if (!Number.isInteger(number)) throw usageError(`--${name} attend un nombre entier (reçu : ${raw}).`)
  return number
}

/**
 * Les valeurs d'une option répétable, ou `undefined` sans elle.
 * @param {Values} values
 * @param {string} name
 */
export function allOf(values, name) {
  const value = values[name]
  return Array.isArray(value) && value.length ? value : undefined
}

/**
 * Les paires `clé=valeur` d'une option répétable, dans l'ordre, ou `undefined` sans elle.
 * @param {Values} values
 * @param {string} name
 * @returns {[string, string][] | undefined}
 */
export function pairsOf(values, name) {
  return allOf(values, name)?.map((pair) => {
    const at = pair.indexOf("=")
    if (at < 1) throw usageError(`--${name} attend clé=valeur (reçu : ${pair}).`)
    return [pair.slice(0, at), pair.slice(at + 1)]
  })
}

/**
 * Deux options contraires (`--unsubscribed`, `--subscribed`) : vrai, faux, ou `undefined` sans aucune.
 * @param {Values} values
 * @param {string} yes
 * @param {string} no
 */
export function switchOf(values, yes, no) {
  if (values[yes] && values[no]) throw usageError(`Donne --${yes} ou --${no}, pas les deux.`)
  return values[yes] ? true : values[no] ? false : undefined
}

/**
 * Le texte d'un fichier, relatif au dossier courant.
 * @param {string} cwd
 * @param {string} path
 */
export function readText(cwd, path) {
  try {
    return readFileSync(resolve(cwd, path), "utf8")
  } catch {
    throw usageError(`Fichier illisible : ${path}.`)
  }
}

/**
 * Le JSON d'un fichier, relatif au dossier courant.
 * @param {string} cwd
 * @param {string} path
 * @returns {unknown}
 */
export function readJson(cwd, path) {
  const text = readText(cwd, path)
  try {
    return JSON.parse(text)
  } catch {
    throw usageError(`JSON illisible : ${path}.`)
  }
}

/** Option `--from-file` : tout le corps de la requête dans un fichier JSON, complété par les autres options. */
export const FROM_FILE = /** @type {import("./command.js").OptionSpec} */ ({
  type: "string",
  description: "fichier JSON du corps de la requête, tel quel ; les autres options le complètent",
  mcp: false,
})

/**
 * L'objet JSON de `--from-file`, ou `{}` sans l'option.
 * @param {string} cwd
 * @param {Values} values
 * @returns {Record<string, unknown>}
 */
export function bodyFromFile(cwd, values) {
  const file = stringOf(values["from-file"])
  if (file === undefined) return {}
  const base = readJson(cwd, file)
  if (typeof base !== "object" || base === null || Array.isArray(base)) throw usageError(`${file} doit contenir un objet JSON.`)
  return /** @type {Record<string, unknown>} */ (base)
}

/**
 * Un texte qui s'efface : `undefined` sans l'option, `null` pour un texte vide (`--website ""`), sinon le texte.
 * @param {Values} values
 * @param {string} name
 */
export function clearable(values, name) {
  const value = stringOf(values[name])
  return value === "" ? null : value
}

/** Option `--html-file`, commune à `mail send` et `mail broadcasts create`. */
export const HTML_FILE = /** @type {import("./command.js").OptionSpec} */ ({
  type: "string",
  description: "fichier du corps en HTML (à la place de --html)",
  mcp: false,
})

/**
 * Le HTML de `--html` ou de `--html-file`, ou `undefined` sans aucun des deux.
 * @param {string} cwd
 * @param {Values} values
 */
export function htmlOf(cwd, values) {
  const file = stringOf(values["html-file"])
  if (file !== undefined && values.html !== undefined) throw usageError("Donne --html ou --html-file, pas les deux.")
  return file === undefined ? stringOf(values.html) : readText(cwd, file)
}

/**
 * Un objet sans ses champs `undefined` : le corps d'une requête ne porte que les options données.
 * @param {Record<string, unknown>} body
 */
export function defined(body) {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined))
}
