// Clés de Statistiques et de Documentation : `login --module`, `whoami` par module, `logout`.
import assert from "node:assert/strict"
import { stat, readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { describe, it } from "node:test"

import { Output } from "../src/output.js"
import { findCommand } from "../src/registry.js"
import { api, cleanEnv, KEY, onlyJson, runCli } from "./helpers.js"

/** Fausse clé de test, composée à l'exécution : aucun littéral ne ressemble à un secret pour le scan. */
const fakeKey = (/** @type {string} */ module, /** @type {number} */ length) => ["hgdc", module, "0123456789abcdef".slice(0, length)].join("_")

/** Le fichier de `basalte login` d'un environnement. @param {NodeJS.ProcessEnv} env */
const authOf = (env) => join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte", "auth.json")

describe("login --module", () => {
  it("--token-stdin note le module ; whoami le range sous son nom ; un module inconnu : 2", async () => {
    const env = await cleanEnv()
    const login = await runCli(["login", "--token-stdin", "--module", "analytics", "--json"], { env, input: fakeKey("analytics", 16) })
    assert.equal(login.code, 0, login.stderr)
    assert.equal(onlyJson(login.stdout).module, "analytics")
    assert.deepEqual(JSON.parse(await readFile(authOf(env), "utf8")), { token: fakeKey("analytics", 16), module: "analytics" })
    const who = await runCli(["whoami"], { env })
    assert.equal(who.code, 0, who.stderr)
    assert.match(who.stdout, /^Statistiques : clé hgdc_analytics_…cdef, lue dans .*auth\.json\./)
    const unknown = await runCli(["login", "--token-stdin", "--module", "billing", "--json"], { env, input: KEY })
    assert.equal(unknown.code, 2)
    assert.match(onlyJson(unknown.stdout).error.remedy, /host, mail, status, analytics, docs/)
  })

  /**
   * La connexion par appareil dans un terminal, contre une fausse API qui valide tout de suite pour `granted`.
   * @param {string} granted le module de la clé rendue
   * @param {string[]} args
   */
  async function deviceLogin(granted, args) {
    /** @type {string[]} */
    const calls = []
    const server = createServer((req, res) => {
      req.resume()
      req.on("end", () => {
        calls.push(`${req.method} ${req.url}`)
        if (req.url === "/api/v1/device/revoke") return res.writeHead(204).end()
        res.writeHead(200, { "content-type": "application/json" })
        if (req.url === "/api/v1/device/code")
          return res.end(JSON.stringify({ device_code: "dc", user_code: "BCDF-GHJK", verification_uri: "https://app.hgdc.ch/appareil", expires_in: 600, interval: 1 }))
        res.end(JSON.stringify({ access_token: fakeKey("x", 16), basalte: { module: granted, organization_name: "Acme" } }))
      })
    })
    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)))
    const address = /** @type {import("node:net").AddressInfo} */ (server.address())
    const env = await cleanEnv()
    let stderr = ""
    const output = new Output({ json: true, stdout: { write: () => true }, stderr: { write: (text) => (stderr += text), isTTY: true }, env: {} })
    const { command, rest } = findCommand(["login", ...args, "--no-browser", "--api", `http://127.0.0.1:${address.port}`])
    try {
      const code = await command.run({ env, cwd: process.cwd(), stdin: Object.assign(new PassThrough(), { isTTY: true }), output }, command.parse(rest))
      return { code, stderr, calls, env }
    } catch (error) {
      return { code: output.error(error), stderr, calls, env, error }
    } finally {
      server.close()
    }
  }

  it("par l'application : rappelle le module ; une clé d'un autre module est révoquée, rien n'est enregistré", async () => {
    const wrong = await deviceLogin("mail", ["--module", "docs"])
    assert.equal(wrong.code, 3)
    assert.match(wrong.stderr, /choisis le module Documentation/)
    assert.match(String(wrong.error), /Clé reçue pour E-mails, pas pour Documentation : rien n'est enregistré, la clé est révoquée/)
    assert.ok(wrong.calls.includes("POST /api/v1/device/revoke"))
    await assert.rejects(stat(authOf(wrong.env)))

    const right = await deviceLogin("docs", ["--module", "docs"])
    assert.equal(right.code, 0, right.stderr)
    assert.ok(!right.calls.includes("POST /api/v1/device/revoke"))
    assert.equal(JSON.parse(await readFile(authOf(right.env), "utf8")).module, "docs")
  })
})

describe("whoami par module", () => {
  it("une ligne par module, dans l'ordre host, mail, status, analytics, docs ; sans BASALTE_TOKEN aussi", async () => {
    const env = await cleanEnv({ BASALTE_DOCS_TOKEN: fakeKey("docs", 14), BASALTE_TOKEN: fakeKey("host", 14), BASALTE_ANALYTICS_TOKEN: fakeKey("analytics", 14) })
    const json = onlyJson((await runCli(["whoami", "--json"], { env })).stdout)
    assert.deepEqual(json.keys.map((/** @type {{ module: string }} */ k) => k.module), ["host", "analytics", "docs"])
    assert.equal(json.source, "BASALTE_TOKEN")
    const text = await runCli(["whoami"], { env })
    assert.match(text.stdout, /Déploiements : clé hgdc_host_…abcd, lue dans BASALTE_TOKEN\.\nStatistiques : clé hgdc_analytics_…abcd, lue dans BASALTE_ANALYTICS_TOKEN\.\nDocumentation : /)
    const docsOnly = await runCli(["whoami", "--json"], { env: await cleanEnv({ BASALTE_DOCS_TOKEN: fakeKey("docs", 14) }) })
    assert.equal(docsOnly.code, 0)
    assert.equal(onlyJson(docsOnly.stdout).source, "BASALTE_DOCS_TOKEN")
    assert.equal((await runCli(["whoami"], { env: await cleanEnv() })).code, 3)
  })

  it("logout révoque une clé de Statistiques ; sans la route, dit où la révoquer", async () => {
    const server = await api({ override: (req) => (req.path === "/api/v1/device/revoke" ? { status: 404, json: {} } : undefined) })
    const env = await cleanEnv({ BASALTE_API: server.api })
    assert.equal((await runCli(["login", "--token-stdin", "--module", "analytics"], { env, input: KEY })).code, 0)
    const out = await runCli(["logout"], { env })
    assert.equal(out.code, 0)
    assert.match(out.stderr, /page « Clés d'API » du module Statistiques/)
    await assert.rejects(stat(authOf(env)))
  })
})
