// Build du framework par `vercel build`, hors ligne : les réglages viennent de Déploiements (`.vercel/project.json`
// écrit ici), les variables passent par l'environnement du processus, jamais par un fichier. La clé n'y entre pas :
// un paquet installé ou un script de build ne peut ni déployer ni lire d'autres variables.

import { spawn } from "node:child_process"
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { isAbsolute, join, resolve, sep } from "node:path"

/** Version de la CLI Vercel qui construit, la même que les workflows de Basalte. */
export const VERCEL_VERSION = "63.1.2"

/**
 * Variables jamais transmises au build. `npm_config_package` : posée par `npx -p …` (l'alias `basalte-deploy`),
 * elle ferait chercher `vercel` dans le paquet de la CLI au lieu de l'installer.
 */
const WITHHELD = [
  "BASALTE_TOKEN",
  "BASALTE_TOKEN_FILE",
  "INPUT_TOKEN",
  "VERCEL_TOKEN",
  "VERCEL_ORG_ID",
  "VERCEL_PROJECT_ID",
  "npm_config_package",
]

/**
 * @typedef {{ id: string, framework: string | null, rootDirectory: string | null, installCommand: string | null,
 *   buildCommand: string | null, outputDirectory: string | null, nodeVersion: string | null }} Settings
 */

/** @param {Settings} settings */
export function projectJson(settings) {
  /** @type {Record<string, string>} */
  const kept = {}
  for (const key of /** @type {const} */ ([
    "framework",
    "rootDirectory",
    "installCommand",
    "buildCommand",
    "outputDirectory",
    "nodeVersion",
  ])) {
    const value = settings[key]
    if (value !== null && value !== "") kept[key] = value
  }
  // `orgId` n'est lu par `vercel build` que pour être présent : aucun appel ne part avec lui.
  return { projectId: settings.id, orgId: "basalte", settings: kept }
}

/**
 * @param {NodeJS.ProcessEnv} parent
 * @param {Record<string, string>} values
 */
export function buildEnv(parent, values) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...parent }
  for (const key of WITHHELD) delete env[key]
  return { ...env, ...values }
}

/** @param {string} path */
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  )

/**
 * `basalte.json` a le contenu d'un `vercel.json`, mais `vercel build` ne lit que ce nom-là : il prend sa place le temps
 * du build. Rend la fonction qui le remet.
 * @param {string} dir dossier du projet dans le dépôt (`rootDirectory`)
 * @returns {Promise<() => Promise<void>>}
 */
export async function useBasalteJson(dir) {
  const own = join(dir, "basalte.json")
  const theirs = join(dir, "vercel.json")
  if (!(await exists(own))) return async () => {}
  if (await exists(theirs))
    throw new Error("Le projet a un basalte.json et un vercel.json. Garde un seul fichier : basalte.json.")
  await rename(own, theirs)
  return () => rename(theirs, own)
}

/**
 * Lance `vercel build` dans `root`, ligne par ligne vers `onLine`. Rend le code de sortie.
 * L'ancien `.vercel/project.json`, s'il y en avait un, est remis après, comme `basalte.json`.
 * @param {{ root: string, settings: Settings, production: boolean, env: Record<string, string>,
 *   onLine: (line: string) => void, command?: string[] }} options
 * @returns {Promise<number>}
 */
export async function runBuild(options) {
  const root = resolve(options.root)
  const project = resolve(root, options.settings.rootDirectory ?? "")
  if (project !== root && !project.startsWith(root + sep))
    throw new Error(`Dossier du projet hors du dépôt : ${options.settings.rootDirectory}`)
  const dir = join(root, ".vercel")
  const file = join(dir, "project.json")
  const previous = await readFile(file, "utf8").catch(() => null)
  const command = options.command ?? [
    "npx",
    "--yes",
    `vercel@${VERCEL_VERSION}`,
    "build",
    "--yes",
    ...(options.production ? ["--prod"] : []),
  ]
  // Sur un runner, le cache de npm (et la CLI que npx y range) vit dans le dossier du job : un runner auto-hébergé
  // partage son HOME entre dépôts, un build ne doit pas pouvoir y changer la CLI d'un autre.
  const npmCache = process.env.RUNNER_TEMP ? { npm_config_cache: join(process.env.RUNNER_TEMP, "basalte-npm") } : {}
  /** @type {() => Promise<void>} */
  let restoreConfig = async () => {}
  try {
    restoreConfig = await useBasalteJson(project)
    await mkdir(dir, { recursive: true })
    await rm(join(dir, "output"), { recursive: true, force: true })
    await writeFile(file, JSON.stringify(projectJson(options.settings)))
    return await run(command, root, buildEnv({ ...process.env, ...npmCache }, options.env), options.onLine)
  } finally {
    await restoreConfig().catch(() => undefined)
    if (previous === null) await rm(file, { force: true }).catch(() => undefined)
    else await writeFile(file, previous).catch(() => undefined)
  }
}

/**
 * @param {string[]} command
 * @param {string} cwd
 * @param {NodeJS.ProcessEnv} env
 * @param {(line: string) => void} onLine
 * @returns {Promise<number>}
 */
export function run(command, cwd, env, onLine) {
  const [bin, ...args] = command
  if (!bin) throw new Error("Commande de build vide.")
  return new Promise((resolve, reject) => {
    // Coquille sous Windows pour une commande cherchée dans le PATH seulement : `npx` y est un `.cmd`.
    // La commande est fixe (aucune entrée de l'utilisateur) : la joindre évite l'avertissement DEP0190 de Node.
    const shell = process.platform === "win32" && !isAbsolute(bin)
    /** @type {import("node:child_process").SpawnOptionsWithStdioTuple<"ignore", "pipe", "pipe">} */
    const options = { cwd, env, stdio: ["ignore", "pipe", "pipe"], shell }
    const child = shell ? spawn(command.join(" "), options) : spawn(bin, args, options)
    let pending = ""
    /** @param {Buffer} chunk */
    const take = (chunk) => {
      pending += chunk.toString("utf8")
      const parts = pending.split(/\r?\n/)
      pending = parts.pop() ?? ""
      for (const line of parts) onLine(line)
    }
    child.stdout.on("data", take)
    child.stderr.on("data", take)
    child.on("error", reject)
    child.on("close", (code, signal) => {
      if (pending) onLine(pending)
      resolve(code ?? (signal ? 1 : 0))
    })
  })
}
