// L'exécutable lui-même, lancé comme un utilisateur le lance, contre la fausse API. Le build passe par un faux `npx`
// placé en tête du PATH : rien ne part sur le réseau.

import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { chmod, mkdtemp, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { after, describe, it } from "node:test"
import { fileURLToPath } from "node:url"

import { fakeApi } from "./fake-api.js"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))
const ALIAS = fileURLToPath(new URL("../src/alias.js", import.meta.url))
const FAKE_VERCEL = fileURLToPath(new URL("./fake-vercel.js", import.meta.url))
const KEY = "test-key"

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
async function cleanEnv(extra = {}) {
  /** @type {NodeJS.ProcessEnv} */
  const env = {}
  for (const [key, value] of Object.entries(process.env))
    if (!/^(BASALTE_|GITHUB_|RUNNER_)/.test(key)) env[key] = value
  env.XDG_CONFIG_HOME = await mkdtemp(join(tmpdir(), "basalte-config-"))
  env.NO_COLOR = "1"
  return { ...env, ...extra }
}

/**
 * @param {string[]} args
 * @param {{ env: NodeJS.ProcessEnv, input?: string, cwd?: string, bin?: string }} options
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string }>}
 */
function runCli(args, options) {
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
function onlyJson(stdout) {
  const lines = stdout.trim().split("\n")
  assert.equal(lines.length, 1, `stdout doit tenir en un objet : ${stdout}`)
  return JSON.parse(/** @type {string} */ (lines[0]))
}

const servers = /** @type {Array<{ close: () => Promise<unknown> }>} */ ([])
after(async () => {
  for (const server of servers) await server.close()
})

/** @param {Parameters<typeof fakeApi>[0]} [options] */
async function api(options) {
  const server = await fakeApi(options)
  servers.push(server)
  return server
}

/** Environnement d'un déploiement : faux `npx` en tête du PATH (la clé du PATH s'écrit `Path` sous Windows). */
async function deployEnv(/** @type {Record<string, string>} */ extra) {
  const env = await cleanEnv(extra)
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH"
  env[pathKey] = `${await fakeNpxDir()}${delimiter}${env[pathKey] ?? ""}`
  return env
}

describe("aide", () => {
  it("liste les commandes, les codes de sortie, et l'aide de chaque commande", async () => {
    const env = await cleanEnv()
    const top = await runCli(["--help"], { env })
    assert.equal(top.code, 0)
    for (const word of ["deploy", "whoami", "login", "logout", "Codes de sortie", "BASALTE_TOKEN"]) assert.match(top.stdout, new RegExp(word))
    const deploy = await runCli(["deploy", "--help"], { env })
    assert.equal(deploy.code, 0)
    assert.match(deploy.stdout, /--project <valeur>/)
    const bare = await runCli([], { env })
    assert.equal(bare.code, 2)
    assert.equal(bare.stdout, "")
  })

  it("--help --json décrit tout ce que la CLI accepte", async () => {
    const { code, stdout } = await runCli(["--help", "--json"], { env: await cleanEnv() })
    assert.equal(code, 0)
    const all = onlyJson(stdout)
    assert.deepEqual(
      all.commands.map((/** @type {{ name: string }} */ command) => command.name),
      ["deploy", "whoami", "login", "logout"],
    )
    assert.deepEqual(
      all.exitCodes.map((/** @type {{ code: number }} */ exit) => exit.code),
      [0, 1, 2, 3, 4, 5, 6],
    )
    const deploy = all.commands[0]
    assert.ok(deploy.options.some((/** @type {{ name: string }} */ option) => option.name === "json"))
  })
})

describe("erreurs et codes de sortie", () => {
  it("option inconnue, argument en trop, commande inconnue : usage (2)", async () => {
    const env = await cleanEnv()
    for (const args of [["deploy", "--nope"], ["deploy", "x"], ["nope"], ["--zz"]]) {
      const { code, stderr } = await runCli(args, { env })
      assert.equal(code, 2, args.join(" "))
      assert.match(stderr, /Erreur :/)
    }
    const json = await runCli(["deploy", "--nope", "--json"], { env })
    assert.equal(json.code, 2)
    assert.deepEqual(onlyJson(json.stdout).error.code, "usage")
  })

  it("clé absente : authentification (3), sans appel à l'API", async () => {
    const server = await api()
    const { code, stdout } = await runCli(["deploy", "--project", "site", "--api", server.api, "--json"], { env: await cleanEnv() })
    assert.equal(code, 3)
    assert.equal(onlyJson(stdout).error.code, "auth_missing")
    assert.equal(server.calls.length, 0)
  })

  it("problem+json de l'API : refus (5) avec son motif ; clé refusée (3) ; projet introuvable (4)", async () => {
    const server = await api({
      override: (req) =>
        req.method === "POST" && req.path === "/builds"
          ? { status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Branche trop longue.", errors: { branch: "200 caractères au plus." } } }
          : undefined,
    })
    const env = await deployEnv({ BASALTE_TOKEN: KEY })
    const refused = await runCli(["deploy", "--project", "site", "--api", server.api, "--json"], { env })
    assert.equal(refused.code, 5)
    const error = onlyJson(refused.stdout).error
    assert.equal(error.code, "validation_failed")
    assert.match(error.message, /Branche trop longue/)
    assert.match(error.message, /branch : 200 caractères/)

    const denied = await runCli(["whoami", "--project", "site", "--api", server.api], { env: { ...env, BASALTE_TOKEN: "autre" } })
    assert.equal(denied.code, 3)
    assert.match(denied.stderr, /Clé inconnue/)

    const missing = await api({ override: () => ({ status: 404, json: { title: "Introuvable", status: 404 } }) })
    const notFound = await runCli(["whoami", "--project", "x", "--api", missing.api], { env })
    assert.equal(notFound.code, 4)
  })
})

describe("deploy", () => {
  it("--json : un objet sur stdout, le journal sur stderr, jamais la clé", async () => {
    const server = await api()
    const cwd = await mkdtemp(join(tmpdir(), "basalte-site-"))
    const { code, stdout, stderr } = await runCli(["deploy", "--project", "site", "--api", server.api, "--json"], {
      env: await deployEnv({ BASALTE_TOKEN: KEY }),
      cwd,
    })
    assert.equal(code, 0, stderr)
    assert.deepEqual(onlyJson(stdout), { ok: true, deployment: "dpl_1", url: "https://site.hgdc.cloud", status: "ready" })
    assert.match(stderr, /faux vercel .*vercel@[0-9.]+ build/)
    assert.match(stderr, /Prêt : https:\/\/site\.hgdc\.cloud/)
    assert.ok(!stdout.includes(KEY) && !stderr.includes(KEY))
    assert.equal(server.calls.filter((call) => call.method === "POST" && call.path === "/deployments").length, 1)
  })

  it("en texte, l'adresse seule sur stdout ; l'alias basalte-deploy vaut basalte deploy", async () => {
    const server = await api()
    const env = await deployEnv({ BASALTE_TOKEN: KEY, BASALTE_PROJECT: "site" })
    const text = await runCli(["--api", server.api], { env, cwd: await mkdtemp(join(tmpdir(), "basalte-site-")), bin: ALIAS })
    assert.equal(text.code, 0, text.stderr)
    assert.equal(text.stdout, "https://site.hgdc.cloud\n")
  })
})

describe("login, whoami, logout", () => {
  it("enregistre la clé (600), la montre masquée, l'éprouve sur un projet, puis la retire", async () => {
    const server = await api()
    const env = await cleanEnv()
    const token = "hgdc_host_0123456789abcdef"
    const login = await runCli(["login", "--token-stdin"], { env, input: `${token}\n` })
    assert.equal(login.code, 0, login.stderr)
    const file = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte", "auth.json")
    // Sous Windows, Node ne règle que la lecture seule : le mode n'y dit rien (README).
    if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600)

    const local = await runCli(["whoami", "--json"], { env })
    assert.equal(local.code, 0)
    assert.deepEqual(onlyJson(local.stdout), { ok: true, key: "hgdc_host_…cdef", source: file, verified: false })
    assert.equal(server.calls.length, 0)

    const saved = await runCli(["whoami", "--project", "site", "--api", server.api], { env })
    assert.equal(saved.code, 3, "la clé enregistrée n'est pas celle de la fausse API")

    const checked = await runCli(["login", "--token-stdin"], { env, input: KEY })
    assert.equal(checked.code, 0)
    const verified = await runCli(["whoami", "--project", "site", "--api", server.api, "--json"], { env })
    assert.equal(verified.code, 0, verified.stderr)
    const result = onlyJson(verified.stdout)
    assert.equal(result.verified, true)
    assert.equal(result.route, "GET /api/v1/host/projects/{project}")
    assert.equal(result.project.slug, "site")
    for (const output of [login, local, verified]) assert.ok(!output.stdout.includes(token) && !output.stderr.includes(token))

    const logout = await runCli(["logout"], { env })
    assert.equal(logout.code, 0)
    assert.match(logout.stderr, /Clé retirée/)
    assert.equal((await runCli(["whoami"], { env })).code, 3)
  })

  it("refuse login sans --token-stdin et une entrée vide (2)", async () => {
    const env = await cleanEnv()
    assert.equal((await runCli(["login"], { env })).code, 2)
    assert.equal((await runCli(["login", "--token-stdin"], { env, input: "" })).code, 2)
  })
})
