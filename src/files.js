// Fichiers d'un build : tout `.vercel/output`, plus les fichiers qu'une fonction désigne hors de ce dossier par le
// `filePathMap` de son `.vc-config.json` (Next.js trace ainsi ses `node_modules`). Comme `vercel deploy --prebuilt`,
// un lien symbolique part tel quel : mode 120000 et, pour contenu, sa cible (Next.js, SvelteKit et Nuxt relient
// ainsi leurs dossiers `.func`). Déploiements le recrée ; le suivre doublerait la fonction ou sortirait du dossier.

import { createHash } from "node:crypto"
import { lstat, readdir, readFile, readlink, stat } from "node:fs/promises"
import { join, relative, sep } from "node:path"

export const OUTPUT = ".vercel/output"
/** Plafonds de l'API (`shared/host/deployFiles.ts` de l'Espace HGDC). */
export const MAX_FILES = 15_000
export const MAX_FILE_SIZE = 20 * 1024 * 1024

/** @typedef {{ file: string, sha: string, size: number, mode: number, abs: string, link: boolean }} Entry */

/**
 * Octets envoyés pour une entrée : le fichier, ou la cible d'un lien.
 * @param {Entry} entry
 */
export const contentOf = async (entry) => (entry.link ? Buffer.from(await readlink(entry.abs)) : await readFile(entry.abs))

/** @param {Uint8Array} bytes */
export const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex")

/** @param {string} path */
const toPosix = (path) => path.split(sep).join("/")

/**
 * @param {string} dir
 * @returns {AsyncGenerator<string>}
 */
async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else if (entry.isFile() || entry.isSymbolicLink()) yield path
  }
}

/**
 * Chemins relatifs à la racine du projet (le dossier qui contient `.vercel/output`).
 * @param {string} root
 * @returns {Promise<string[]>}
 */
export async function outputFiles(root) {
  const out = join(root, OUTPUT)
  const info = await stat(out).catch(() => null)
  if (!info?.isDirectory()) throw new Error(`Pas de dossier ${OUTPUT} dans ${root} : le build n'a rien produit.`)
  /** @type {Set<string>} */
  const files = new Set()
  for await (const path of walk(out)) files.add(toPosix(relative(root, path)))
  for (const config of [...files].filter((file) => file.endsWith("/.vc-config.json"))) {
    const raw = JSON.parse(await readFile(join(root, config), "utf8"))
    const map = raw && typeof raw === "object" ? raw.filePathMap : undefined
    if (!map || typeof map !== "object") continue
    for (const source of Object.values(map)) {
      if (typeof source !== "string") continue
      const file = toPosix(source)
      if (file.startsWith("/") || file.split("/").includes("..") || /^[a-zA-Z]:/.test(file))
        throw new Error(`${config} désigne un fichier hors du projet : ${file}`)
      files.add(file)
    }
  }
  return [...files].sort()
}

/**
 * Empreinte, taille et mode de chaque fichier. Refuse avant tout envoi ce que l'API refuserait.
 * @param {string} root
 * @param {string[]} files
 * @returns {Promise<Entry[]>}
 */
export async function manifest(root, files) {
  if (files.length > MAX_FILES) throw new Error(`${files.length} fichiers : l'API en accepte ${MAX_FILES} au plus.`)
  /** @type {Entry[]} */
  const entries = []
  for (const file of files) {
    const abs = join(root, file)
    const info = await lstat(abs)
    const bytes = info.isSymbolicLink() ? Buffer.from(await readlink(abs)) : await readFile(abs)
    if (bytes.length > MAX_FILE_SIZE)
      throw new Error(`${file} pèse ${(bytes.length / 1024 / 1024).toFixed(1)} Mio : 20 Mio au plus par fichier.`)
    entries.push({ file, sha: sha1(bytes), size: bytes.length, mode: info.mode, abs, link: info.isSymbolicLink() })
  }
  return entries
}
