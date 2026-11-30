// Les familles `projects`, `deployments`, `env` et `logs`, sur l'exécutable, contre la fausse API : texte et JSON,
// projet manquant (2), confirmation hors terminal (2), valeur d'une variable jamais en sortie, journal en NDJSON.

import assert from "node:assert/strict"
import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"

import { api, cleanEnv, KEY, onlyJson, runCli } from "./helpers.js"

const SECRET = "valeur-tres-secrete"
const PROJECT = ["--project", "site"]

/** @param {string} url @param {Record<string, string>} [extra] */
const envOf = (url, extra = {}) => cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: url, ...extra })

/** @param {Awaited<ReturnType<typeof api>>} server @param {string} method @param {string} path */
const callsTo = (server, method, path) => server.calls.filter((call) => call.method === method && call.path === path)

describe("projets et déploiements", () => {
  it("projects list : un projet par ligne ; --json rend la réponse de l'API", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const text = await runCli(["projects", "list"], { env })
    assert.equal(text.code, 0, text.stderr)
    assert.match(text.stdout, /^site +prj_1 +Site +dpl_1\n$/)
    const json = await runCli(["projects", "list", "--json"], { env })
    assert.equal(onlyJson(json.stdout).data[0].slug, "site")
  })

  it("deployments list : la production marquée, la page suivante sur stderr, le projet obligatoire", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const listed = await runCli(["deployments", "list", ...PROJECT, "--target", "production", "--limit", "1"], { env })
    assert.equal(listed.code, 0, listed.stderr)
    assert.match(listed.stdout, /^dpl_1 +1970-01-01 00:00 +production +ready +en ligne +main +https:\/\/site\.hgdc\.cloud\n$/)
    assert.match(listed.stderr, /--cursor c2/)
    const query = callsTo(server, "GET", "/deployments")[0]?.query
    assert.equal(query?.get("target"), "production")
    assert.equal(query?.get("limit"), "1")
    const missing = await runCli(["deployments", "list"], { env })
    assert.equal(missing.code, 2)
    assert.match(missing.stderr, /--project/)
  })

  it("promote et rollback : --yes obligatoire hors terminal, rien d'envoyé sans", async () => {
    const server = await api()
    const env = await envOf(server.api)
    for (const args of [["deployments", "promote", "dpl_1", ...PROJECT], ["deployments", "rollback", ...PROJECT]]) {
      const refused = await runCli(args, { env })
      assert.equal(refused.code, 2)
      assert.match(refused.stderr, /--yes/)
    }
    assert.equal(server.calls.filter((call) => call.method === "POST").length, 0)
    const promoted = await runCli(["deployments", "promote", "dpl_1", ...PROJECT, "--yes"], { env })
    assert.equal(promoted.code, 0, promoted.stderr)
    assert.equal(promoted.stdout, "https://site.hgdc.cloud\n")
    const back = await runCli(["deployments", "rollback", ...PROJECT, "--to", "dpl_0", "--yes", "--json"], { env })
    assert.equal(onlyJson(back.stdout).target, "production")
    assert.deepEqual(JSON.parse(callsTo(server, "POST", "/rollback")[0]?.body.toString() ?? ""), { deployment: "dpl_0" })
  })
})

describe("variables", () => {
  it("env set lit la valeur sur l'entrée standard, sans le saut de ligne final, et ne l'écrit jamais", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const set = await runCli(["env", "set", "API_KEY", ...PROJECT, "--target", "production", "--sensitive", "--json"], { env, input: `${SECRET}\n` })
    assert.equal(set.code, 0, set.stderr)
    assert.doesNotMatch(set.stdout + set.stderr, new RegExp(SECRET))
    assert.equal(onlyJson(set.stdout).type, "sensitive")
    const body = JSON.parse(callsTo(server, "POST", "/env")[0]?.body.toString() ?? "")
    assert.deepEqual(body, { key: "API_KEY", value: SECRET, targets: ["production"], type: "sensitive" })
  })

  it("env set --from-file ; sans --target ou sans valeur : erreur d'usage, rien d'envoyé", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const dir = await mkdtemp(join(tmpdir(), "basalte-env-"))
    await writeFile(join(dir, "valeur.txt"), `${SECRET}\r\n`)
    const set = await runCli(["env", "set", "SITE_URL", ...PROJECT, "--target", "preview", "--from-file", "valeur.txt"], { env, cwd: dir })
    assert.equal(set.code, 0, set.stderr)
    assert.match(set.stderr, /SITE_URL posée \(preview, plain\)/)
    assert.equal(JSON.parse(callsTo(server, "POST", "/env")[0]?.body.toString() ?? "").value, SECRET)
    assert.equal((await runCli(["env", "set", "A", ...PROJECT], { env, input: SECRET })).code, 2)
    assert.equal((await runCli(["env", "set", "A", ...PROJECT, "--target", "preview"], { env, input: "" })).code, 2)
    assert.equal((await runCli(["env", "set", "A", ...PROJECT, "--value", SECRET, "--target", "preview"], { env })).code, 2)
    assert.equal(callsTo(server, "POST", "/env").length, 1)
  })

  it("env list montre les noms ; env remove demande --yes, puis retire chaque ligne du nom", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const listed = await runCli(["env", "list", ...PROJECT], { env })
    assert.match(listed.stdout, /^API_KEY +production,preview +sensitive +env_1\n$/)
    assert.equal((await runCli(["env", "remove", "API_KEY", ...PROJECT], { env })).code, 2)
    assert.equal((await runCli(["env", "remove", "AUTRE", ...PROJECT, "--yes"], { env })).code, 4)
    const removed = await runCli(["env", "remove", "API_KEY", ...PROJECT, "--yes", "--json"], { env })
    assert.equal(removed.code, 0, removed.stderr)
    assert.deepEqual(onlyJson(removed.stdout), { ok: true, key: "API_KEY", removed: ["env_1"] })
    assert.equal(callsTo(server, "DELETE", "/env/env_1").length, 1)
  })
})

describe("logs", () => {
  const LINES = [
    { type: "log", id: "l1", text: "npm run build", level: "info", stream: "ci" },
    { type: "log", id: "l2", text: "Publication", level: "info" },
  ]

  it("écrit tout le journal, lignes du build comprises ; --json en NDJSON, l'état en dernier", async () => {
    const server = await api({ logs: [[...LINES], [...LINES]] })
    const env = await envOf(server.api)
    const text = await runCli(["logs", "dpl_1", ...PROJECT], { env })
    assert.equal(text.code, 0, text.stderr)
    assert.equal(text.stdout, "npm run build\nPublication\n")
    assert.match(text.stderr, /dpl_1 : ready/)
    const json = await runCli(["logs", "dpl_1", ...PROJECT, "--follow", "--json"], { env })
    const events = json.stdout.trim().split("\n").map((line) => JSON.parse(line))
    assert.deepEqual(events.map((event) => event.type), ["log", "log", "state"])
    assert.equal(events.at(-1).ok, true)
  })

  it("code 1 pour un déploiement en erreur", async () => {
    const failed = { type: "state", id: "dpl_1", url: "https://site.hgdc.cloud", status: "error", done: true, errorMessage: "Build raté" }
    const server = await api({ logs: [[LINES[1], failed]] })
    const followed = await runCli(["logs", "dpl_1", ...PROJECT, "--follow"], { env: await envOf(server.api) })
    assert.equal(followed.code, 1)
    assert.match(followed.stderr, /error \(Build raté\)/)
  })
})
