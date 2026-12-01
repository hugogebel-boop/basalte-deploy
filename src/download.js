// Ce que l'API rend en octets (export CSV de Statistiques, PDF d'une facture, fichier de la facturation) : écrit dans
// un fichier, jamais par-dessus un fichier qui existe sans --force, ou sur stdout tel quel, jamais vers un terminal
// pour un fichier binaire. Rien d'autre ne va alors sur stdout.

import { existsSync, writeFileSync } from "node:fs"
import { basename, resolve } from "node:path"

import { stringOf } from "./command.js"
import { usageError } from "./errors.js"

/**
 * Options `-o` et `--force`, hors de `basalte mcp` (elles écrivent sur le poste).
 * @param {string} where ce que fait la commande sans `-o`
 * @returns {Record<string, import("./command.js").OptionSpec>}
 */
export const downloadOptions = (where) => ({
  output: { type: "string", short: "o", description: `fichier où écrire, ou - pour stdout (défaut : ${where})`, mcp: false },
  force: { type: "boolean", description: "remplace le fichier s'il existe déjà", mcp: false },
})

/**
 * Le nom de fichier de `Content-Disposition` (`filename*` en UTF-8 d'abord), réduit à un nom sans dossier ni
 * caractère refusé par Windows : il vient du serveur, et d'un fichier déposé par quelqu'un d'autre.
 * @param {Response} response
 * @param {string} fallback
 */
export function fileNameOf(response, fallback) {
  const header = response.headers.get("content-disposition") ?? ""
  let name = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1]
  try {
    name = name === undefined ? undefined : decodeURIComponent(name)
  } catch {
    name = undefined
  }
  name ??= /filename="([^"]*)"/i.exec(header)?.[1]
  const clean = basename((name ?? "").replace(/[\\/]/g, "/"))
    .replace(/[\u0000-\u001f<>:"|?*]/g, "_")
    .replace(/^\.+/, "")
    .trim()
  return clean || fallback
}

/**
 * Où écrire, lu avant tout appel : une erreur d'usage part avant le téléchargement.
 * @param {import("./command.js").Context} ctx
 * @param {import("./command.js").Values} values
 * @param {{ binary: boolean, stdoutByDefault: boolean }} spec
 * @returns {{ stdout: true } | { stdout: false, file: string | undefined }} `file` absent : le nom donné par l'API
 */
export function downloadTarget(ctx, values, spec) {
  const given = stringOf(values.output)
  const stdout = given === "-" || (given === undefined && spec.stdoutByDefault)
  if (stdout) {
    if (ctx.output.json) throw usageError("--json écrit un objet sur stdout : le fichier ne peut pas y aller aussi.", "Donne -o <fichier>.")
    if (spec.binary && ctx.output.stdout.isTTY)
      throw usageError("Le fichier est binaire : la CLI ne l'écrit pas dans un terminal.", "Donne -o <fichier>, ou redirige stdout : `> fichier`.")
    return { stdout: true }
  }
  if (given !== undefined && !values.force && existsSync(resolve(ctx.cwd, given)))
    throw usageError(`${given} existe déjà : rien n'est remplacé.`, "Donne --force pour le remplacer, ou -o <autre fichier>.")
  return { stdout: false, file: given }
}

/**
 * Écrit les octets d'une réponse à l'endroit de `downloadTarget`. Dans un fichier : son chemin sur stdout (ou en
 * `--json`), écrit en `wx` sans --force, pour ne jamais remplacer un fichier apparu entre-temps.
 * @param {import("./command.js").Context} ctx
 * @param {import("./command.js").Values} values
 * @param {ReturnType<typeof downloadTarget>} target
 * @param {Response} response
 * @param {string} fallback nom de fichier si l'API n'en donne pas
 */
export async function saveDownload(ctx, values, target, response, fallback) {
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (target.stdout) {
    ctx.output.stdout.write(bytes)
    return
  }
  const name = target.file ?? fileNameOf(response, fallback)
  const path = resolve(ctx.cwd, name)
  try {
    writeFileSync(path, bytes, { flag: values.force ? "w" : "wx" })
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST")
      throw usageError(`${name} existe déjà : rien n'est remplacé.`, "Donne --force pour le remplacer, ou -o <autre fichier>.")
    throw error
  }
  ctx.output.result({ file: path, size: bytes.length }, path)
}
