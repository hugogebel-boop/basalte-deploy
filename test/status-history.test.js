// Contrôles et pannes d'un moniteur, gestes de la console sur un incident, clés de Surveillance (0.11.0), sur
// l'exécutable, contre la fausse API : texte et --json, pagination, sens de la fusion, confirmation refusée, 403 d'une
// clé « Lecture », 404, 422 champ par champ.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { assertWriteKeyRemedy, bodies, commandCases, onlyJson, runCli, statusSetup } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

const MONITOR = "/api/v1/status/monitors/mon_1"
const INCIDENT = "/api/v1/status/incidents/inc_1"

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  { args: ["status", "monitors", "checks", "mon_1"], path: `${MONITOR}/checks`, text: /^2026-11-30T10:00:00\.000Z +échec +forge +812 ms +HTTP 503 +Réponse 503\n$/, json: json({ next_cursor: "c2" }), usage: ["status", "monitors", "checks", "mon_1", "--cursor"] },
  { args: ["status", "monitors", "outages", "mon_1"], path: `${MONITOR}/outages`, text: /^out_1 +2026-11-29T08:00:00\.000Z +en cours +Réponse 503 +forge,edge\n$/, json: json({ has_more: false }), usage: ["status", "monitors", "outages"] },
  { args: ["status", "incidents", "rename", "inc_1", "--title", "Paiements lents"], path: INCIDENT, text: /^$/, json: json({ message: "Titre modifié." }), usage: ["status", "incidents", "rename", "inc_1"] },
  { args: ["status", "incidents", "edit-update", "inc_1", "upd_1", "--body", "Corrigé."], path: `${INCIDENT}/updates/upd_1`, text: /^$/, json: json({ id: "inc_1" }), usage: ["status", "incidents", "edit-update", "inc_1", "--body", "Corrigé."] },
  { args: ["status", "incidents", "take-over", "inc_1"], path: `${INCIDENT}/take-over`, text: /^$/, json: json({ id: "inc_1" }), usage: ["status", "incidents", "take-over"] },
  { args: ["status", "incidents", "merge", "inc_2", "--into", "inc_1", "--yes"], path: `${INCIDENT}/merge`, text: /^$/, json: json({ message: "Incidents fusionnés." }), usage: ["status", "incidents", "merge", "inc_2", "--yes"] },
  { args: ["status", "incidents", "delete", "inc_1", "--yes"], path: INCIDENT, text: /^$/, json: json({ id: "inc_1" }), usage: ["status", "incidents", "delete", "--yes"] },
  { args: ["status", "keys", "list"], path: "/api/v1/status/keys", text: /^key_1 +test-…-key +active +CLI basalte +status\.write +2026-11-30 +en usage\n$/, json: json({ data: [{ id: "key_1", name: "CLI basalte", preview: "test-…-key", scopes: ["status.write"], status: "active", created_at: "2026-11-01T10:00:00.000Z", created_by: "Anne", expires_at: null, last_used_at: "2026-11-30T10:00:00.000Z" }] }), usage: ["status", "keys", "list", "key_1"] },
]

commandCases(CASES)

describe("status monitors checks", () => {
  it("filtres en requête, page suivante sur stderr", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "monitors", "checks", "mon_1", "--result", "fail", "--status-code", "503", "--since", "2026-11-30T00:00:00+01:00", "--limit", "50"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /Page suivante : --cursor c2/)
    const query = server.calls[0]?.query
    assert.deepEqual(Object.fromEntries(query ?? []), { result: "fail", status_code: "503", since: "2026-11-30T00:00:00+01:00", limit: "50" })
  })
})

describe("status incidents : gestes de la console", () => {
  it("get montre l'identifiant de chaque mise à jour ; edit-update envoie le texte", async () => {
    const { server, env } = await statusSetup()
    const get = await runCli(["status", "incidents", "get", "inc_1"], { env })
    assert.match(get.stdout, /investigating {2}upd_1\n/)
    await runCli(["status", "incidents", "edit-update", "inc_1", "upd_1", "--body", "Corrigé."], { env })
    assert.deepEqual(bodies(server, "PATCH", `${INCIDENT}/updates/upd_1`), [{ body: "Corrigé." }])
  })

  it("merge : l'incident de --into reste, l'autre part en absorbed_id ; sans --yes hors terminal : 2, rien n'est fondu", async () => {
    const { server, env } = await statusSetup()
    const refused = await runCli(["status", "incidents", "merge", "inc_2", "--into", "inc_1", "--json"], { env })
    assert.equal(refused.code, 2)
    assert.match(onlyJson(refused.stdout).error.message, /Fondre l'incident inc_2 dans inc_1 \? Seul inc_1 restera, c'est sans retour\./)
    assert.equal(server.calls.length, 0)
    assert.equal((await runCli(["status", "incidents", "merge", "inc_2", "--into", "inc_1", "--yes"], { env })).code, 0)
    assert.deepEqual(bodies(server, "POST", `${INCIDENT}/merge`), [{ absorbed_id: "inc_2" }])
  })

  it("delete sans --yes hors terminal : 2 ; titre refusé : 5 champ par champ", async () => {
    const { server, env } = await statusSetup()
    assert.equal((await runCli(["status", "incidents", "delete", "inc_1"], { env })).code, 2)
    assert.equal(server.calls.length, 0)
    const long = await runCli(["status", "incidents", "rename", "inc_1", "--title", "x".repeat(121)], { env })
    assert.equal(long.code, 5)
    assert.match(long.stderr, /- title : Too big/)
  })

  it("clé « Lecture » : 3, le remède demande une clé « Écriture »", async () => {
    await assertWriteKeyRemedy([
      ["incidents", "rename", "inc_1", "--title", "X"],
      ["incidents", "take-over", "inc_1"],
      ["incidents", "delete", "inc_1", "--yes"],
      ["keys", "list"],
    ])
  })

  it("identifiant inconnu : 4", async () => {
    const { env } = await statusSetup()
    for (const args of [["monitors", "checks", "mon_9"], ["monitors", "outages", "mon_9"], ["incidents", "take-over", "inc_9"], ["incidents", "delete", "inc_9", "--yes"]])
      assert.equal((await runCli(["status", ...args], { env })).code, 4, args.join(" "))
  })
})
