// Domaine propre d'une page de statut et abonnés (0.11.0), sur l'exécutable, contre la fausse API : texte et --json,
// table des enregistrements, `verify` et son code, --wait jusqu'à « verified » ou au délai, 403 d'une clé « Lecture »,
// 404, adresses d'abonnés absentes de --debug, confirmation refusée.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { PAGE_DOMAIN, PAGE_DOMAIN_VERIFIED, SUBSCRIBER_EMAIL } from "./fake-products.js"
import { assertWriteKeyRemedy, bodies, cleanEnv, commandCases, onlyJson, runCli, statusSetup } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

const DOMAIN = "/api/v1/status/pages/pg_1/domain"
const SUBSCRIBERS = "/api/v1/status/pages/pg_1/subscribers"

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  {
    args: ["status", "pages", "domain", "get", "pg_1"],
    path: DOMAIN,
    text: /^Domaine +: status\.exemple\.ch\nÉtat +: pending\nAjouté le +: 2026-11-30T10:00:00\.000Z\n\nRÔLE +TYPE +NOM +NOM COMPLET +VALEUR +ÉTAT\npreuve +TXT +_hgdc-status\.status +_hgdc-status\.status\.exemple\.ch +hgdc-status-verify=abc123 +en attente\npointage +CNAME +status +status\.exemple\.ch +edge\.host\.hgdc\.ch\n$/,
    json: json({ available: true, domain: PAGE_DOMAIN.domain }),
    usage: ["status", "pages", "domain", "get"],
  },
  { args: ["status", "pages", "domain", "set", "pg_1", "status.exemple.ch"], path: DOMAIN, text: /^RÔLE +TYPE/, json: json({ id: "pg_1", domain: PAGE_DOMAIN.domain }), usage: ["status", "pages", "domain", "set", "pg_1"] },
  { args: ["status", "pages", "domain", "remove", "pg_1", "--yes"], path: DOMAIN, text: /^$/, json: json({ id: "pg_1" }), usage: ["status", "pages", "domain", "remove", "--yes"] },
  { args: ["status", "subscribers", "list", "pg_1"], path: SUBSCRIBERS, text: /^sub_1 +confirmé +lea@client\.ch +2026-11-02 +tous les composants\n$/, json: json({ next_cursor: "c2", has_more: true }), usage: ["status", "subscribers", "list", "pg_1", "--limit"] },
  { args: ["status", "subscribers", "remove", "pg_1", "sub_1", "--yes"], path: `${SUBSCRIBERS}/sub_1`, text: /^$/, json: json({ id: "sub_1" }), usage: ["status", "subscribers", "remove", "pg_1", "--yes"] },
]

commandCases(CASES)

/** Une API dont le domaine reste `pending` `pendingRounds` lectures, puis `last`. @param {number} pendingRounds */
const domainAfter = (pendingRounds, last = /** @type {unknown} */ (PAGE_DOMAIN_VERIFIED)) => {
  let round = 0
  return statusSetup({ override: (req) => (req.method === "GET" && req.path === DOMAIN ? { json: round++ < pendingRounds ? PAGE_DOMAIN : last } : undefined) })
}

describe("status pages domain set", () => {
  it("écrit les enregistrements à créer, alignés, puis la commande de vérification ; le nom part tel quel", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "pages", "domain", "set", "pg_1", "status.exemple.ch"], { env })
    assert.equal(out.code, 0, out.stderr)
    const lines = out.stdout.trimEnd().split("\n")
    assert.equal(lines.length, 3)
    assert.equal(new Set(lines.map((line) => line.search(/ {2}(TYPE|TXT|CNAME) /))).size, 1, "colonnes alignées")
    assert.match(out.stderr, /Crée ces enregistrements chez ton fournisseur DNS, puis lance `basalte status pages domain verify pg_1 --wait`\./)
    assert.deepEqual(bodies(server, "PUT", DOMAIN), [{ hostname: "status.exemple.ch" }])
  })

  it("nom refusé : 5, le motif champ par champ", async () => {
    const { env } = await statusSetup()
    const out = await runCli(["status", "pages", "domain", "set", "pg_1", "status"], { env })
    assert.equal(out.code, 5)
    assert.match(out.stderr, /- hostname : Nom de domaine invalide/)
  })
})

describe("status pages domain verify", () => {
  it("code 1 tant que le domaine n'est pas vérifié ; code 0 une fois vérifié ; une seule relance", async () => {
    const { server, env } = await statusSetup()
    const pending = await runCli(["status", "pages", "domain", "verify", "pg_1"], { env })
    assert.equal(pending.code, 1)
    assert.match(pending.stdout, /^État +: pending$/m)
    assert.equal(server.calls.filter((call) => call.method === "POST").length, 1)
    const done = await domainAfter(0)
    const ok = await runCli(["status", "pages", "domain", "verify", "pg_1", "--json"], { env: done.env })
    assert.equal(ok.code, 0, ok.stderr)
    assert.equal(onlyJson(ok.stdout).domain.status, "verified")
  })

  it("--wait : relit l'état jusqu'à « verified », sans relancer la vérification ; code 0", async () => {
    const { server, env } = await domainAfter(2)
    const out = await runCli(["status", "pages", "domain", "verify", "pg_1", "--wait", "--interval", "0.01"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /status\.exemple\.ch : pending\n/)
    assert.match(out.stdout, /^État +: verified$/m)
    assert.equal(server.calls.filter((call) => call.method === "GET").length, 3)
    assert.equal(server.calls.filter((call) => call.method === "POST").length, 1)
  })

  it("--wait au délai dépassé : code 1, wait_timeout, le remède redonne la commande", async () => {
    const { env } = await domainAfter(1000)
    const late = await runCli(["status", "pages", "domain", "verify", "pg_1", "--wait", "--interval", "0.02", "--timeout", "0.1", "--json"], { env })
    assert.equal(late.code, 1)
    const error = onlyJson(late.stdout).error
    assert.equal(error.code, "wait_timeout")
    assert.match(error.message, /status\.exemple\.ch toujours pending après 0\.1 s/)
    assert.match(error.remedy, /basalte status pages domain verify pg_1 --wait/)
  })

  it("mêmes options d'attente que les autres domaines", async () => {
    const help = await runCli(["status", "pages", "domain", "verify", "--help"], { env: await cleanEnv() })
    assert.match(help.stdout, /--interval .*\(défaut : 15\)/)
    assert.match(help.stdout, /--timeout .*\(défaut : 600\)/)
    assert.match(help.stdout, /Code 0 si le domaine est vérifié, 1 sinon\./)
  })
})

describe("status pages domain : sans domaine, confirmation, clé", () => {
  it("get sans domaine : 0, la commande pour en poser un ; remove sans domaine : 4 ; verify : 5 avec le motif", async () => {
    const { env } = await statusSetup()
    const none = await runCli(["status", "pages", "domain", "get", "pg_2"], { env })
    assert.equal(none.code, 0)
    assert.equal(none.stdout, "")
    assert.match(none.stderr, /basalte status pages domain set pg_2 <nom>/)
    assert.equal((await runCli(["status", "pages", "domain", "remove", "pg_2", "--yes"], { env })).code, 4)
    const verify = await runCli(["status", "pages", "domain", "verify", "pg_2"], { env })
    assert.equal(verify.code, 5)
    assert.match(verify.stderr, /Cette page n'a pas de domaine\./)
  })

  it("remove sans --yes hors terminal : 2, la question nomme le domaine, rien n'est retiré", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "pages", "domain", "remove", "pg_1", "--json"], { env })
    assert.equal(out.code, 2)
    assert.match(onlyJson(out.stdout).error.message, /Retirer status\.exemple\.ch de la page pg_1 \? La page ne répondra plus sur status\.exemple\.ch\./)
    assert.ok(server.calls.every((call) => call.method === "GET"))
  })

  it("clé « Lecture » : 3, le remède demande une clé « Écriture », lectures comprises", async () => {
    await assertWriteKeyRemedy([
      ["pages", "domain", "get", "pg_1"],
      ["pages", "domain", "set", "pg_1", "status.exemple.ch"],
      ["pages", "domain", "verify", "pg_1"],
      ["subscribers", "list", "pg_1"],
      ["subscribers", "remove", "pg_1", "sub_1", "--yes"],
    ])
  })

  it("page inconnue : 4", async () => {
    const { env } = await statusSetup()
    for (const args of [["pages", "domain", "get", "pg_9"], ["subscribers", "list", "pg_9"], ["subscribers", "remove", "pg_1", "sub_9", "--yes"]])
      assert.equal((await runCli(["status", ...args], { env })).code, 4, args.join(" "))
  })
})

describe("status subscribers", () => {
  it("les adresses sortent sur stdout seulement, jamais dans --debug ; filtres en requête", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "subscribers", "list", "pg_1", "--search", "lea", "--status", "confirmed", "--debug"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /lea@client\.ch/)
    assert.match(out.stderr, /\[debug\] GET \/api\/v1\/status\/pages\/pg_1\/subscribers 200/)
    assert.ok(!out.stderr.includes(SUBSCRIBER_EMAIL) && !out.stderr.includes("lea"), out.stderr)
    assert.match(out.stderr, /Page suivante : --cursor c2/)
    const query = server.calls[0]?.query
    assert.equal(query?.get("search"), "lea")
    assert.equal(query?.get("status"), "confirmed")
  })

  it("remove sans --yes hors terminal : 2, rien n'est retiré", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "subscribers", "remove", "pg_1", "sub_1"], { env })
    assert.equal(out.code, 2)
    assert.match(out.stderr, /Retirer l'abonné sub_1 de la page pg_1 \? Il ne recevra plus ses e-mails\./)
    assert.equal(server.calls.length, 0)
  })
})
