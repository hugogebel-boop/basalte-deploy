// La famille `keys`, sur l'exécutable, contre la fausse API : liste (la clé en usage marquée), révocation confirmée,
// refus de révoquer la clé en usage sans --yes, 403, 404.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { api, cleanEnv, commandCases, KEY, onlyJson, runCli } from "./helpers.js"

commandCases([
  { args: ["keys", "list"], path: "/api/v1/host/keys", text: /^key_cli +test-…-key +active +CLI basalte +host:write +organisation +2026-12-01 +en usage\nkey_repo +hgdc_host_…9Qa1 +active +GitHub site +host:deploy,host:env_read +site\n$/, json: (/** @type {any} */ r) => assert.equal(r.data.length, 2), usage: ["keys", "list", "x"] },
  {
    args: ["analytics", "keys", "list"],
    path: "/api/v1/analytics/keys",
    text: /^key_1 +test-…-key +active +Tableau de bord +lecture et écriture +lit l'organisation et la facturation +\d{4}-\d{2}-\d{2} +en usage\n$/,
    json: (/** @type {any} */ r) => assert.deepEqual(r.data[0].orgReads, ["org.read", "billing.read"]),
    usage: ["analytics", "keys", "list", "x"],
  },
  {
    args: ["docs", "keys", "list"],
    path: "/api/v1/docs/keys",
    text: /^key_1 +test-…-key +active +Tableau de bord +synchronisation +\d{4}-\d{2}-\d{2} +en usage\n$/,
    json: (/** @type {any} */ r) => assert.equal(r.data[0].access, "sync"),
    usage: ["docs", "keys", "list", "x"],
  },
  { args: ["keys", "revoke", "key_repo", "--yes"], path: ["/api/v1/host/keys", "/api/v1/host/keys/key_repo"], text: /^$/, json: (/** @type {any} */ r) => assert.deepEqual(r, { ok: true, id: "key_repo", revoked: true }), usage: ["keys", "revoke", "--yes"] },
])

/** Une fausse API et l'environnement qui y mène. @param {Parameters<typeof api>[0]} [options] @param {string} [token] */
async function setup(options, token = KEY) {
  const server = await api(options)
  return { server, env: await cleanEnv({ BASALTE_TOKEN: token, BASALTE_API: server.api }) }
}

const deletes = (/** @type {Awaited<ReturnType<typeof api>>} */ server) => server.calls.filter((call) => call.method === "DELETE")

describe("keys revoke", () => {
  it("une autre clé : confirmation (2 sans --yes hors terminal), puis DELETE", async () => {
    const { server, env } = await setup()
    const refused = await runCli(["keys", "revoke", "key_repo", "--json"], { env })
    assert.equal(refused.code, 2)
    assert.match(onlyJson(refused.stdout).error.message, /Révoquer la clé GitHub site \(hgdc_host_…9Qa1\) \? Ce qui s'en sert sera refusé\. Confirme avec --yes/)
    assert.equal(deletes(server).length, 0)
    const done = await runCli(["keys", "revoke", "key_repo", "--yes"], { env })
    assert.equal(done.code, 0, done.stderr)
    assert.match(done.stderr, /Clé hgdc_host_…9Qa1 révoquée\./)
    assert.equal(deletes(server)[0]?.path, "/api/v1/host/keys/key_repo")
  })

  it("la clé en usage : refusée sans --yes, `basalte logout` en remède ; avec --yes, révoquée", async () => {
    const { server, env } = await setup()
    const refused = await runCli(["keys", "revoke", "key_cli", "--json"], { env })
    assert.equal(refused.code, 2)
    const error = onlyJson(refused.stdout).error
    assert.match(error.message, /test-…-key est la clé que cette commande utilise/)
    assert.match(error.remedy, /La voie normale : `basalte logout`/)
    assert.equal(deletes(server).length, 0)
    assert.equal((await runCli(["keys", "revoke", "key_cli", "--yes"], { env })).code, 0)
    assert.equal(deletes(server).length, 1)
  })

  it("une clé du kit se reconnaît à son aperçu (préfixe et quatre derniers caractères)", async () => {
    const token = `hgdc_host_${"a".repeat(34)}9Qa1`
    const keys = { data: [{ id: "key_repo", createdAt: 1, name: "CLI", prefix: "hgdc_host_…9Qa1", createdBy: "a", lastUsedAt: null, scopes: ["host:write"], expiresAt: null, projectSlug: null, legacy: false, status: "active" }] }
    const { env } = await setup({ override: (req) => (req.method === "GET" ? { json: keys } : { json: { id: "key_repo", revoked: true } }) }, token)
    assert.match((await runCli(["keys", "list"], { env })).stdout, /en usage\n$/)
    assert.equal((await runCli(["keys", "revoke", "key_repo"], { env })).code, 2)
  })

  it("403 : clé d'accès complet demandée ; clé inconnue : 4", async () => {
    const forbidden = { status: 403, json: { title: "Refusé", status: 403, detail: "Cette clé ne peut pas faire ce geste." } }
    const { env } = await setup({ override: (req) => (req.path.startsWith("/api/v1/host/keys") ? forbidden : undefined) })
    const out = await runCli(["keys", "list", "--json"], { env })
    assert.equal(out.code, 3)
    assert.match(onlyJson(out.stdout).error.remedy, /Accès complet/)
    const ok = await setup()
    assert.equal((await runCli(["keys", "revoke", "key_x", "--yes"], { env: ok.env })).code, 4)
  })
})
