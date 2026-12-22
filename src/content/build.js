// Le travail de `@hgdc/cli/astro` : lire le contenu, le repérer, construire la version modifiable. À part de l'intégration
// pour que ses types (`astro.d.ts`) ne montrent que ce qu'un site appelle.

import { execFileSync, spawn } from "node:child_process"
import { readdir, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join, relative, sep } from "node:path"

import { markDocument } from "./marks.js"

/** Posée par le premier build pour le second ; un site ne la règle jamais lui-même. */
export const EDIT = "BASALTE_CONTENT_EDIT"
export const EDIT_PREFIX = "/_basalte/site"
export const MANIFEST_VERSION = 1

/** Les fichiers JSON d'un dossier, par nom sans extension. @param {string} dir */
export async function readContent(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const paths = entries.filter((e) => e.isFile() && e.name.endsWith(".json")).map((e) => join(e.parentPath, e.name))
  /** @type {Record<string, unknown>} */
  const files = {}
  for (const path of paths.toSorted()) files[fileName(dir, path)] = await readJson(path)
  return files
}

/** @param {string} path */
async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"))
  } catch (error) {
    throw new Error(`${path} n'est pas du JSON valide (${error instanceof Error ? error.message : error})`, { cause: error })
  }
}

/** @param {string} dir @param {string} path */
const fileName = (dir, path) => relative(dir, path).split(sep).join("/").replace(/\.json$/, "")

/** Greffon Vite : un JSON de contenu importé par le site porte ses repères. @param {string} dir @param {import("./marks.js").Fields} fields */
export function markPlugin(dir, fields) {
  const root = dir.split(sep).join("/")
  return {
    name: "basalte:content",
    enforce: /** @type {const} */ ("pre"),
    /** @param {string} code @param {string} id */
    transform(code, id) {
      const path = id.split("?")[0] ?? ""
      if (!path.startsWith(`${root}/`) || !path.endsWith(".json")) return null
      const name = path.slice(root.length + 1).replace(/\.json$/, "")
      return { code: JSON.stringify(markDocument(name, JSON.parse(code), fields)), map: null }
    },
  }
}

/** Le HTML d'une page modifiable : jamais indexée, pont chargé avant tout le reste. @param {string} html @param {string} app */
export const withBridge = (html, app) =>
  html.replace(
    /<head(?:\s[^>]*)?>/i,
    (head) => `${head}<meta name="robots" content="noindex"><script src="${app}/contenu/pont.js"></script>`,
  )

/** Le commit construit, pour que l'Espace HGDC sache quelle version est en ligne. @param {string} root */
export function commitOf(root) {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
  } catch {
    return null
  }
}

/** Le second build, dans son propre processus. @param {string} root @param {string} outDir @returns {Promise<void>} */
export function buildEditable(root, outDir) {
  const require = createRequire(join(root, "package.json"))
  const manifest = require.resolve("astro/package.json")
  const { bin } = require(manifest)
  const cli = join(manifest, "..", typeof bin === "string" ? bin : bin.astro)
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, "build", "--root", root, "--outDir", outDir], {
      cwd: root,
      env: { ...process.env, [EDIT]: "1" },
      stdio: ["ignore", "ignore", "inherit"],
    })
    child.on("error", fail)
    child.on("exit", (code) => (code === 0 ? done() : fail(new Error(`astro build s'est arrêté (code ${code}).`))))
  })
}

/** Ne garde de la version modifiable que ses pages et leurs fichiers, et y pose le pont. @param {string} dir @param {string} app */
export async function finishEditable(dir, app) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    if (/\.html$/.test(entry.name)) await writeFile(path, withBridge(await readFile(path, "utf8"), app))
    else if (/\.(?:xml|txt|md)$/.test(entry.name)) await rm(path)
  }
}

