// Le lien d'un dossier à un projet de Déploiements : `.hgdc/project.json`, écrit par `hgdc link`. Il ne porte
// aucun secret : le projet, et l'adresse de l'API si elle n'est pas celle par défaut.
// Ordre de résolution du projet : --project, puis HGDC_PROJECT, puis le lien le plus proche en remontant depuis le
// dossier de travail, jusqu'à la racine ou au premier dossier qui contient `.git`.

import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { usageError } from "./errors.js"

export const LINK_DIR = ".hgdc"
export const LINK_FILE = join(LINK_DIR, "project.json")
/** Le lien d'avant le changement de nom, lu si le dossier n'a pas le nouveau. */
export const LEGACY_LINK_FILE = join(".basalte", "project.json")

/** Une adresse d'API comparable : sans barre finale. @param {string} api */
export const normalApi = (api) => api.replace(/\/+$/, "")

/**
 * Le fichier du lien le plus proche, ou `undefined`.
 * @param {string} dir dossier de départ
 * @returns {string | undefined}
 */
export function findLinkFile(dir) {
  for (let current = dir; ; current = dirname(current)) {
    const file = [LINK_FILE, LEGACY_LINK_FILE].map((name) => join(current, name)).find((path) => existsSync(path))
    if (file) return file
    if (existsSync(join(current, ".git")) || dirname(current) === current) return undefined
  }
}

/**
 * Le lien le plus proche, lu, ou `undefined`.
 * @param {string} dir
 * @returns {{ project: string, api?: string, organization?: string, file: string } | undefined}
 */
export function findLink(dir) {
  const file = findLinkFile(dir)
  return file ? readLink(file) : undefined
}

/** @param {string} file */
function readLink(file) {
  const broken = usageError(`Lien de projet illisible : ${file}.`, "Relance `hgdc link`, ou retire-le avec `hgdc unlink`.")
  /** @type {unknown} */
  let saved
  try {
    saved = JSON.parse(readFileSync(file, "utf8"))
  } catch {
    throw broken
  }
  const record = saved && typeof saved === "object" ? /** @type {Record<string, unknown>} */ (saved) : {}
  if (typeof record.project !== "string" || !record.project) throw broken
  if (record.api !== undefined && (typeof record.api !== "string" || !record.api)) throw broken
  const organization = typeof record.organization === "string" && record.organization ? record.organization : undefined
  return { project: record.project, ...(record.api ? { api: record.api } : {}), ...(organization ? { organization } : {}), file }
}

/**
 * Le projet de la commande. Un lien qui vise une autre API que celle de la commande est refusé : la clé ne part jamais
 * vers l'adresse d'un fichier du dossier (un dépôt cloné peut en apporter un) sans qu'on l'ait dite.
 * @param {import("./command.js").Context} ctx
 * @param {{ flag: string | undefined, dir: string, api: string, name: string }} from
 */
export function resolveProject(ctx, from) {
  const explicit = from.flag ?? ctx.env.HGDC_PROJECT
  if (explicit) return explicit
  const link = findLink(from.dir)
  if (!link)
    throw usageError(
      "Indique le projet : --project <projet>, HGDC_PROJECT, ou lie le dossier avec `hgdc link`.",
      `Lance \`hgdc ${from.name} --help\`.`,
    )
  if (link.api && normalApi(link.api) !== normalApi(from.api))
    throw usageError(
      `Le lien ${link.file} vise l'API ${link.api}, la commande ${from.api}.`,
      `Passe --api ${link.api} (ou HGDC_API) pour la confirmer, ou relance \`hgdc link\`.`,
    )
  if (!ctx.output.json) ctx.output.trace(`projet ${link.project}, lu dans ${link.file}`)
  return link.project
}
