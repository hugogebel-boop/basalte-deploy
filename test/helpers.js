// Aides des tests de l'exécutable : lancer la CLI comme un utilisateur, dans un environnement propre, contre la fausse
// API. Le build passe par un faux `npx` placé en tête du PATH : rien ne part sur le réseau.

import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { chmod, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { after } from "node:test"
import { fileURLToPath } from "node:url"

import { fakeApi } from "./fake-api.js"

export const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))
export const ALIAS = fileURLToPath(new URL("../src/alias.js", import.meta.url))
const FAKE_VERCEL = fileURLToPath(new URL("./fake-vercel.js", import.meta.url))
export const KEY = "test-key"

/** Un dossier de faux `npx`, pour Windows (`npx.cmd`, trouvé par cmd.exe) et ailleurs (script shell). */
async function fakeNpxDir() {
  const dir = await mkdtemp(join(tmpdir(), "basalte-npx-"))
  await writeFile(join(dir, "npx.cmd"), `@"${process.execPath}" "${FAKE_VERCEL}" %*\r\n`)
  await writeFile(join(dir, "npx"), `#!/bin/sh\nexec "${process.execPath}" "${FAKE_VERCEL}" "$@"\n`)
  await chmod(join(dir, "npx"), 0o755)
  return dir
}

/**
 * Environnement propre : ni clé, ni variable de GitHub Actions du runner de la CI, un dossier de configuration neuf.
 * @param {Record<string, string>} [extra]
 */
export async function cleanEnv(extra = {}) {
  /** @type {NodeJS.ProcessEnv} */
  const env = {}
  for (const [key, value] of Object.entries(process.env))
    if (!/^(BASALTE_|GITHUB_|RUNNER_)/.test(key)) env[key] = value
  env.XDG_CONFIG_HOME = await mkdtemp(join(tmpdir(), "basalte-config-"))
  env.NO_COLOR = "1"
  return { ...env, ...extra }
}

/** Environnement d'un déploiement : faux `npx` en tête du PATH (la clé du PATH s'écrit `Path` sous Windows). */
export async function deployEnv(/** @type {Record<string, string>} */ extra) {
  const env = await cleanEnv(extra)
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH"
  env[pathKey] = `${await fakeNpxDir()}${delimiter}${env[pathKey] ?? ""}`
  return env
}

/**
 * @param {string[]} args
 * @param {{ env: NodeJS.ProcessEnv, input?: string, cwd?: string, bin?: string }} options
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string }>}
 */
export function runCli(args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [options.bin ?? CLI, ...args], { env: options.env, cwd: options.cwd ?? tmpdir() })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk) => (stdout += chunk))
    child.stderr.on("data", (chunk) => (stderr += chunk))
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(options.input ?? "")
  })
}

/** Un objet JSON, et un seul, sur stdout. @param {string} stdout */
export function onlyJson(stdout) {
  const lines = stdout.trim().split("\n")
  assert.equal(lines.length, 1, `stdout doit tenir en un objet : ${stdout}`)
  return JSON.parse(/** @type {string} */ (lines[0]))
}

const servers = /** @type {Array<{ close: () => Promise<unknown> }>} */ ([])
after(async () => {
  for (const server of servers) await server.close()
})

/** Une fausse API, fermée à la fin du fichier de tests. @param {Parameters<typeof fakeApi>[0]} [options] */
export async function api(options) {
  const server = await fakeApi(options)
  servers.push(server)
  return server
}
