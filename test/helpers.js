// Aides des tests de l'exécutable : lancer la CLI comme un utilisateur, dans un environnement propre, contre la fausse
// API. Le build passe par un faux `npx` placé en tête du PATH : rien ne part sur le réseau.

import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { chmod, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { after, describe, it } from "node:test"
import { fileURLToPath } from "node:url"

import { fakeApi } from "./fake-api.js"

export const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))
export const ALIAS = fileURLToPath(new URL("../src/alias.js", import.meta.url))
const FAKE_VERCEL = fileURLToPath(new URL("./fake-vercel.js", import.meta.url))
export const KEY = "test-key"

/** Fausse clé de test, composée à l'exécution : aucun littéral ne ressemble à un secret pour le scan. */
export const fakeKey = (/** @type {string} */ module, /** @type {number} */ length) => ["hgdc", module, "0123456789abcdef".slice(0, length)].join("_")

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
  // Jamais la vraie API : `whoami` appelle sans --api. Une adresse locale fermée, sauf si le test en donne une.
  env.BASALTE_API = "http://127.0.0.1:9"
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
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string, bytes: Buffer }>} `bytes` : stdout tel quel
 */
export function runCli(args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [options.bin ?? CLI, ...args], { env: options.env, cwd: options.cwd ?? tmpdir() })
    /** @type {Buffer[]} */
    const out = []
    let stderr = ""
    child.stdout.on("data", (chunk) => out.push(chunk))
    child.stderr.on("data", (chunk) => (stderr += chunk))
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout: Buffer.concat(out).toString("utf8"), stderr, bytes: Buffer.concat(out) }))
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

/** Une fausse API et l'environnement qui y mène, la clé dans BASALTE_MAIL_TOKEN. @param {Parameters<typeof fakeApi>[0]} [options] */
export async function mailSetup(options) {
  const server = await api(options)
  return { server, env: await cleanEnv({ BASALTE_MAIL_TOKEN: KEY, BASALTE_API: server.api }) }
}

/** Une fausse API et l'environnement qui y mène, la clé dans BASALTE_STATUS_TOKEN. @param {Parameters<typeof fakeApi>[0]} [options] */
export async function statusSetup(options) {
  const server = await api(options)
  return { server, env: await cleanEnv({ BASALTE_STATUS_TOKEN: KEY, BASALTE_API: server.api }) }
}

/** Les corps JSON des appels `method path`. @param {Awaited<ReturnType<typeof api>>} server @param {string} method @param {string} path */
export const bodies = (server, method, path) =>
  server.calls.filter((call) => call.method === method && call.path === path).map((call) => JSON.parse(String(call.body) || "{}"))

/**
 * Chaque ligne de commande d'E-mails, contre une API qui refuse tout en 403 (clé d'envoi) : code 3, et le remède
 * demande une clé d'E-mails d'accès complet.
 * @param {string[][]} lines arguments après `mail`
 */
export const assertFullKeyRemedy = (/** @type {string[][]} */ lines) =>
  assertKeyRemedy("mail", lines, /clé d'E-mails d'accès complet .* Une clé d'envoi ne fait pas ce geste\./)

/**
 * Chaque ligne de commande de Surveillance, contre une API qui refuse tout en 403 (clé « Lecture ») : code 3, et le
 * remède demande une clé « Écriture ».
 * @param {string[][]} lines arguments après `status`
 */
export const assertWriteKeyRemedy = (lines) => assertKeyRemedy("status", lines, /clé de Surveillance « Écriture » .* Une clé « Lecture » ne fait pas ce geste\./)

/**
 * @param {"mail" | "status"} product
 * @param {string[][]} lines
 * @param {RegExp} remedy
 */
async function assertKeyRemedy(product, lines, remedy) {
  const forbidden = { status: 403, json: { type: "https://hgdc.ch/problems/forbidden", title: "Refusé", status: 403, detail: "Cette clé ne fait pas ce geste." } }
  const { env } = await (product === "mail" ? mailSetup : statusSetup)({ override: () => forbidden })
  for (const args of lines) {
    const out = await runCli([product, ...args, "--json"], { env })
    assert.equal(out.code, 3, args.join(" "))
    assert.match(onlyJson(out.stdout).error.remedy, remedy, args.join(" "))
  }
}

/**
 * Une commande : ses arguments, le ou les chemins qu'elle appelle (le dernier est celui qui écrit), ce que montre sa
 * sortie texte, ce que rend son JSON, et une ligne de commande fautive (option manquante, argument absent ou valeur
 * sans option).
 * @typedef {{ args: string[], path: string | string[], text: RegExp, json: (result: any) => void, usage: string[] }} Case
 */

/** Le nom de la commande : les mots avant la première option ou le premier identifiant. @param {string[]} args */
const nameOf = (args) => {
  const end = args.findIndex((arg) => /^-|_\d|@/.test(arg))
  return (end === -1 ? args : args.slice(0, end)).join(" ")
}

const REFUSAL = { status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Refusé par la fausse API." } }

/**
 * Chaque commande d'une table, sur l'exécutable : texte et --json, ligne fautive, refus de l'API.
 * @param {Case[]} cases
 */
export function commandCases(cases) {
  for (const { args, path, text, json, usage } of cases) {
    const paths = [path].flat()
    const target = paths.at(-1)
    describe(`basalte ${nameOf(args)}`, () => {
      it("texte et --json, sans jamais montrer la clé", async () => {
        const server = await api()
        const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
        const human = await runCli(args, { env })
        assert.equal(human.code, 0, human.stderr)
        assert.match(human.stdout, text)
        const machine = await runCli([...args, "--json"], { env })
        assert.equal(machine.code, 0, machine.stderr)
        json(onlyJson(machine.stdout))
        assert.deepEqual([...new Set(server.calls.map((call) => call.path))], paths)
        for (const output of [human, machine]) assert.ok(!output.stdout.includes(KEY) && !output.stderr.includes(KEY))
      })

      it("ligne fautive : usage (2), sans appel à l'API", async () => {
        const server = await api()
        const { code, stdout } = await runCli([...usage, "--json"], { env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api }) })
        assert.equal(code, 2)
        assert.equal(onlyJson(stdout).error.code, "usage")
        assert.equal(server.calls.length, 0)
      })

      it("refus de l'API : 5, avec son motif", async () => {
        const server = await api({ override: (req) => (req.path === target ? REFUSAL : undefined) })
        const { code, stdout } = await runCli([...args, "--json"], { env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api }) })
        assert.equal(code, 5)
        const error = onlyJson(stdout).error
        assert.equal(error.code, "validation_failed")
        assert.match(error.message, /Refusé par la fausse API/)
      })
    })
  }
}
