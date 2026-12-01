// `basalte mcp` sur l'exécutable : un client JSON-RPC écrit les messages sur l'entrée standard, ferme, et lit une
// réponse par ligne. Poignée de main, liste des outils (forme, annotations, options retirées), appels contre la fausse
// API (succès, erreur d'outil, argument refusé), erreurs JSON-RPC, et la clé jamais dans une réponse.

import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { tmpdir } from "node:os"
import { describe, it } from "node:test"

import { MailSendCommand } from "../src/commands/mail.js"
import { toolOf } from "../src/mcp.js"
import { api, cleanEnv, CLI, KEY } from "./helpers.js"

/**
 * Envoie les messages (objets ou lignes brutes), ferme l'entrée et rend les réponses dans l'ordre d'arrivée.
 * @param {Array<object | string>} messages
 * @param {NodeJS.ProcessEnv} env
 */
function session(messages, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, "mcp"], { env, cwd: tmpdir() })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk) => (stdout += chunk))
    child.stderr.on("data", (chunk) => (stderr += chunk))
    child.on("error", reject)
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`basalte mcp a rendu ${code} : ${stderr}`))
      const lines = stdout.split("\n").filter(Boolean)
      resolve({ responses: lines.map((line) => JSON.parse(line)), stdout })
    })
    child.stdin.end(messages.map((message) => (typeof message === "string" ? message : JSON.stringify(message))).join("\n") + "\n")
  })
}

/** @param {number} id @param {string} method @param {object} [params] */
const request = (id, method, params) => ({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })
/** @param {number} id @param {string} name @param {object} [args] */
const call = (id, name, args = {}) => request(id, "tools/call", { name, arguments: args })

/** @param {any[]} responses @param {number} id */
const byId = (responses, id) => responses.find((response) => response.id === id)

/** Le JSON rendu par l'outil, dans son unique bloc de texte. @param {any} response */
function toolJson(response) {
  assert.equal(response.result.content.length, 1)
  assert.equal(response.result.content[0].type, "text")
  return JSON.parse(response.result.content[0].text)
}

/** @param {string} url */
const envOf = (url) => cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: url })

describe("basalte mcp", () => {
  it("initialize : version reprise si servie, la plus récente sinon ; notification sans réponse", async () => {
    const env = await cleanEnv()
    const { responses } = /** @type {any} */ (
      await session(
        [
          request(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } }),
          { jsonrpc: "2.0", method: "notifications/initialized" },
          request(2, "initialize", { protocolVersion: "1999-01-01", capabilities: {}, clientInfo: { name: "test", version: "0" } }),
          request(3, "ping"),
        ],
        env,
      )
    )
    assert.equal(responses.length, 3)
    const first = byId(responses, 1).result
    assert.equal(first.protocolVersion, "2025-06-18")
    assert.equal(first.serverInfo.name, "basalte")
    assert.match(first.serverInfo.version, /^\d+\.\d+\.\d+/)
    assert.deepEqual(first.capabilities, { tools: { listChanged: false } })
    assert.match(first.instructions, /BASALTE_TOKEN/)
    assert.equal(byId(responses, 2).result.protocolVersion, "2025-11-25")
    assert.deepEqual(byId(responses, 3).result, {})
  })

  it("révision 2026-07-28 : sans initialize, version et capacités dans _meta, server/discover, -32022", async () => {
    const env = await cleanEnv()
    const meta = (/** @type {string} */ version) => ({
      _meta: { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {} },
    })
    const { responses } = /** @type {any} */ (
      await session(
        [
          request(1, "server/discover", meta("2026-07-28")),
          request(2, "tools/list", meta("2026-07-28")),
          request(3, "tools/list", meta("2099-01-01")),
          request(4, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } }),
        ],
        env,
      )
    )
    const discover = byId(responses, 1).result
    assert.equal(discover.resultType, "complete")
    assert.deepEqual(discover.supportedVersions, ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"])
    assert.equal(discover._meta["io.modelcontextprotocol/serverInfo"].name, "basalte")
    assert.equal(discover.cacheScope, "public")
    assert.equal(byId(responses, 2).result.tools.length, 17)
    assert.ok(byId(responses, 2).result.ttlMs > 0)
    assert.equal(byId(responses, 3).error.code, -32022)
    assert.equal(byId(responses, 3).error.data.requested, "2099-01-01")
    assert.equal(byId(responses, 4).error.code, -32602)
  })

  it("tools/list : les outils du registre, schémas fermés, annotations, sans option dangereuse", async () => {
    const env = await cleanEnv()
    const { responses } = /** @type {any} */ (await session([request(1, "tools/list")], env))
    const tools = byId(responses, 1).result.tools
    const names = tools.map((/** @type {any} */ tool) => tool.name)
    assert.deepEqual(names, [
      "whoami", "projects_list", "deployments_list", "deployments_get", "domains_list", "domains_get", "logs", "env_list", "mail_list", "mail_account", "mail_domains_list", "mail_contacts_list",
      "mail_broadcasts_list", "status_monitors_list", "status_monitors_get", "status_incidents_list", "status_incidents_get",
    ])
    // Seulement des lectures : un texte lu par l'agent ne change rien.
    for (const tool of tools) assert.deepEqual(tool.annotations, { readOnlyHint: true }, tool.name)
    // Coût en contexte de la liste, payé à chaque requête de l'agent (README, « Pour un agent »).
    assert.ok(JSON.stringify(tools).length < 7000, String(JSON.stringify(tools).length))
    for (const tool of tools) {
      assert.match(tool.name, /^[a-z_]{1,64}$/)
      assert.ok(tool.description.length > 10, tool.name)
      assert.equal(tool.inputSchema.type, "object")
      assert.equal(tool.inputSchema.additionalProperties, false)
      for (const hidden of ["api", "json", "help", "debug", "follow", "html-file", "yes", "from-file", "wait", "interval", "timeout"])
        assert.ok(!(hidden in tool.inputSchema.properties), `${tool.name} expose ${hidden}`)
    }
    const tool = (/** @type {string} */ name) => tools.find((/** @type {any} */ candidate) => candidate.name === name)
    assert.deepEqual(tool("projects_list").annotations, { readOnlyHint: true })
    assert.deepEqual(tool("logs").inputSchema.required, ["id"])
    assert.deepEqual(tool("deployments_get").annotations, { readOnlyHint: true })
    // Une option répétable devient un tableau (aucun outil servi n'en a plus : schéma vérifié sur la commande).
    const to = /** @type {any} */ (toolOf(new MailSendCommand()).inputSchema.properties.to)
    assert.deepEqual(to, { type: "array", items: { type: "string" }, description: to.description })
    assert.match(tool("deployments_list").inputSchema.properties.project.description, /sinon BASALTE_PROJECT/)
  })

  it("tools/call : le JSON de la commande, les arguments passés à l'API, la clé jamais rendue", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const { responses, stdout } = /** @type {any} */ (
      await session(
        [
          call(1, "projects_list"),
          call(2, "deployments_list", { project: "site", target: "production", limit: "1" }),
          call(3, "logs", { id: "dpl_1", project: "site" }),
          call(5, "whoami"),
          call(6, "domains_get", { domaine: "exemple.ch", project: "site" }),
        ],
        env,
      )
    )
    for (const id of [1, 2, 3, 5, 6]) assert.equal(byId(responses, id).result.isError, undefined, `appel ${id}`)
    assert.equal(toolJson(byId(responses, 1)).data[0].slug, "site")
    const query = server.calls.find((seen) => seen.path === "/deployments")?.query
    assert.equal(query?.get("target"), "production")
    assert.equal(query?.get("limit"), "1")
    const logs = byId(responses, 3).result.content[0].text.split("\n").map((/** @type {string} */ line) => JSON.parse(line))
    assert.equal(logs.at(-1).type, "state")
    assert.equal(toolJson(byId(responses, 5)).keys[0].whoami.organization.name, "Acme SA")
    assert.equal(toolJson(byId(responses, 6)).records[0].type, "TXT")
    assert.ok(!stdout.includes(KEY), "la clé est sortie dans une réponse")
  })

  it("erreur d'outil : isError, message en français et remède ; un argument hors schéma n'appelle pas l'API", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const { responses } = /** @type {any} */ (
      await session(
        [
          call(1, "deployments_list"),
          call(2, "projects_list", { api: "https://ailleurs.example" }),
          call(3, "deployments_list", { project: "site", limit: 1 }),
          call(4, "logs", { project: "site" }),
        ],
        env,
      )
    )
    const missing = byId(responses, 1).result
    assert.equal(missing.isError, true)
    const { error } = toolJson(byId(responses, 1))
    assert.match(error.message, /Indique le projet/)
    assert.ok(error.remedy)
    assert.match(toolJson(byId(responses, 2)).error.message, /Argument inconnu : api\./)
    assert.match(toolJson(byId(responses, 3)).error.message, /Type faux pour limit\./)
    assert.match(toolJson(byId(responses, 4)).error.message, /Arguments attendus/)
    for (const id of [2, 3, 4]) assert.equal(byId(responses, id).result.isError, true)
    assert.equal(server.calls.length, 0)
  })

  it("mail_send n'est pas un outil : un texte lu par l'agent ne fait partir aucun e-mail", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const { responses } = /** @type {any} */ (
      await session([call(1, "mail_send", { from: "a@exemple.ch", to: ["b@exemple.ch"], subject: "S", text: "T" })], env)
    )
    assert.equal(byId(responses, 1).error.code, -32602)
    assert.equal(server.calls.length, 0)
  })

  it("erreurs JSON-RPC : méthode et outil inconnus, JSON illisible, lot refusé", async () => {
    const env = await cleanEnv()
    const { responses } = /** @type {any} */ (
      await session([request(1, "resources/list"), call(2, "deployments_promote", { id: "dpl_1" }), "{pas du json", "[]"], env)
    )
    assert.equal(byId(responses, 1).error.code, -32601)
    assert.equal(byId(responses, 2).error.code, -32602)
    const anonymous = responses.filter((/** @type {any} */ response) => response.id === null).map((/** @type {any} */ response) => response.error.code)
    assert.deepEqual(anonymous.sort(), [-32700, -32600].sort())
  })
})
