// La famille `domains`, sur l'exécutable, contre la fausse API : texte et --json, table DNS, cible envoyée, --wait
// jusqu'à « verified » ou au délai, code de `check`, 403 d'une clé de dépôt, 404, confirmation du retrait.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { DOMAIN, VERIFIED } from "./fake-host.js"
import { api, cleanEnv, commandCases, KEY, onlyJson, runCli } from "./helpers.js"

const PROJECT = ["--project", "site"]
const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

commandCases([
  { args: ["domains", "list", ...PROJECT], path: "/domains", text: /^exemple\.ch +pending +site +certificat pas encore\nwww\.exemple\.ch +pending +redirection → exemple\.ch \(308\) +certificat pas encore\n$/, json: (/** @type {any} */ result) => assert.deepEqual(result.data[0], DOMAIN), usage: ["domains", "list", "x"] },
  { args: ["domains", "get", "exemple.ch", ...PROJECT], path: "/domains/exemple.ch", text: /^Domaine +: exemple\.ch\n[\s\S]*État +: pending\nSert +: site\nCertificat +: pas encore\n\nÉTAT +TYPE +NOM +VALEUR ATTENDUE\nabsent +TXT +_agenthost\.exemple\.ch +hgdc-verification=abc123\nfaux +A +exemple\.ch +62\.83\.79\.79\n/, json: json({ id: "dom_1", status: "pending" }), usage: ["domains", "get", ...PROJECT] },
  { args: ["domains", "set", "exemple.ch", "--branch", "develop", ...PROJECT], path: "/domains/exemple.ch", text: /^$/, json: json({ gitBranch: "develop" }), usage: ["domains", "set", "exemple.ch", ...PROJECT] },
  { args: ["domains", "remove", "exemple.ch", "--yes", ...PROJECT], path: "/domains/exemple.ch", text: /^$/, json: json({ id: "dom_1", deleted: true }), usage: ["domains", "remove", "--yes", ...PROJECT] },
])

/** Une fausse API et l'environnement qui y mène. @param {Parameters<typeof api>[0]} [options] */
async function setup(options) {
  const server = await api(options)
  return { server, env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api, BASALTE_PROJECT: "site" }) }
}

/** Le corps JSON du dernier appel `method path`. @param {Awaited<ReturnType<typeof api>>} server @param {string} method @param {string} path */
const sent = (server, method, path) => JSON.parse(String(server.calls.filter((call) => call.method === method && call.path === path).at(-1)?.body))

/** Une vérification qui rend `pending` `pendingRounds` fois, puis `verified`. @param {number} pendingRounds */
const checks = (pendingRounds) => {
  let round = 0
  return setup({
    override: (req) => (req.method === "POST" && req.path === "/domains/exemple.ch/check" ? { json: round++ < pendingRounds ? DOMAIN : VERIFIED } : undefined),
  })
}

describe("domains add", () => {
  it("écrit les enregistrements à créer, alignés, avec leur état ; la phrase sur stderr ; --www et la cible envoyés", async () => {
    const { server, env } = await setup()
    const out = await runCli(["domains", "add", "exemple.ch", "--www"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /^ÉTAT +TYPE +NOM +VALEUR ATTENDUE\nabsent +TXT +_agenthost\.exemple\.ch +hgdc-verification=abc123\nfaux +A +exemple\.ch +62\.83\.79\.79\nfacultatif +AAAA +exemple\.ch +2a03:4000::1\nabsent +CNAME +www\.exemple\.ch +edge\.host\.hgdc\.ch\nÀ retirer : A exemple\.ch 192\.0\.2\.10 \(pointe ailleurs\)\n$/)
    // Les colonnes tombent au même endroit sur chaque ligne du tableau.
    const table = out.stdout.split("\n").slice(0, 5)
    assert.equal(new Set(table.map((line) => line.search(/(TYPE|TXT|A|AAAA|CNAME) /))).size, 1)
    assert.match(out.stderr, /Crée ces enregistrements chez ton fournisseur DNS, puis lance `basalte domains check exemple\.ch`\./)
    assert.deepEqual(sent(server, "POST", "/domains"), { hostname: "exemple.ch", withWww: true })
    await runCli(["domains", "add", "ancien.ch", "--redirect-to", "exemple.ch", "--status", "301"], { env })
    assert.deepEqual(sent(server, "POST", "/domains"), { hostname: "ancien.ch", redirectTo: "exemple.ch", redirectStatus: 301 })
  })

  it("--json : la réponse de l'API telle quelle, rien d'autre sur stdout", async () => {
    const { env } = await setup()
    const out = await runCli(["domains", "add", "exemple.ch", "--www", "--json"], { env })
    assert.equal(out.code, 0, out.stderr)
    const result = onlyJson(out.stdout)
    assert.deepEqual(result.data.map((/** @type {{ hostname: string }} */ d) => d.hostname), ["exemple.ch", "www.exemple.ch"])
  })

  it("cible fausse : usage (2), rien d'envoyé", async () => {
    const { server, env } = await setup()
    for (const args of [["--redirect-to", "a.ch", "--branch", "main"], ["--status", "301"], ["--redirect-to", "a.ch", "--status", "300"], ["--status", "huit"]])
      assert.equal((await runCli(["domains", "add", "exemple.ch", ...args], { env })).code, 2, args.join(" "))
    assert.equal(server.calls.length, 0)
  })

  it("--wait : relance la vérification jusqu'à « verified », code 0", async () => {
    const { server, env } = await checks(2)
    const out = await runCli(["domains", "add", "exemple.ch", "--wait", "--interval", "0.01"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /exemple\.ch : pending\n[\s\S]*exemple\.ch vérifié\./)
    assert.equal(server.calls.filter((call) => call.path === "/domains/exemple.ch/check").length, 3)
  })

  it("--wait au délai dépassé : code 1, wait_timeout", async () => {
    const { env } = await checks(1000)
    const out = await runCli(["domains", "add", "exemple.ch", "--wait", "--interval", "0.02", "--timeout", "0.1", "--json"], { env })
    assert.equal(out.code, 1)
    const error = onlyJson(out.stdout).error
    assert.equal(error.code, "wait_timeout")
    assert.match(error.message, /exemple\.ch toujours pending après 0\.1 s/)
  })
})

describe("domains check", () => {
  it("code 1 tant que le domaine n'est pas vérifié, état de chaque enregistrement ; code 0 une fois vérifié", async () => {
    const { env } = await setup()
    const pending = await runCli(["domains", "check", "exemple.ch"], { env })
    assert.equal(pending.code, 1)
    assert.match(pending.stdout, /^État +: pending$/m)
    assert.match(pending.stdout, /^faux +A +exemple\.ch +62\.83\.79\.79$/m)
    assert.match(pending.stdout, /^À retirer : A exemple\.ch 192\.0\.2\.10/m)
    const done = await checks(0)
    const verified = await runCli(["domains", "check", "dom_1", "--json"], { env: done.env })
    assert.equal(verified.code, 1, "dom_1 n'est pas surchargé : encore pending")
    const ok = await runCli(["domains", "check", "exemple.ch"], { env: done.env })
    assert.equal(ok.code, 0, ok.stderr)
    assert.match(ok.stdout, /^Certificat +: issued, Let's Encrypt, jusqu'au 2027-03-01 01:00$/m)
    assert.match(ok.stdout, /^ok +TXT /m)
  })

  it("--wait : attend la vérification ; au délai, code 1", async () => {
    const { env } = await checks(1)
    const waited = await runCli(["domains", "check", "exemple.ch", "--wait", "--interval", "0.01", "--json"], { env })
    assert.equal(waited.code, 0, waited.stderr)
    assert.equal(onlyJson(waited.stdout).status, "verified")
    const stuck = await checks(1000)
    const late = await runCli(["domains", "check", "exemple.ch", "--wait", "--interval", "0.02", "--timeout", "0.1"], { env: stuck.env })
    assert.equal(late.code, 1)
    assert.match(late.stderr, /toujours pending/)
  })

  it("le code de sortie est dans l'aide", async () => {
    const help = await runCli(["domains", "check", "--help"], { env: await cleanEnv() })
    assert.match(help.stdout, /Code 0 si le domaine est vérifié, 1 sinon\./)
  })
})

describe("domains : cible, refus, confirmation", () => {
  it("set : --site envoie un corps vide, --redirect-to sa cible ; deux cibles : usage", async () => {
    const { server, env } = await setup()
    const site = await runCli(["domains", "set", "exemple.ch", "--site"], { env })
    assert.equal(site.code, 0, site.stderr)
    assert.match(site.stderr, /exemple\.ch sert maintenant : site\./)
    assert.deepEqual(sent(server, "PATCH", "/domains/exemple.ch"), {})
    await runCli(["domains", "set", "exemple.ch", "--redirect-to", "autre.ch"], { env })
    assert.deepEqual(sent(server, "PATCH", "/domains/exemple.ch"), { redirectTo: "autre.ch" })
    assert.equal((await runCli(["domains", "set", "exemple.ch", "--site", "--branch", "main"], { env })).code, 2)
  })

  it("403 (clé de dépôt ou « Déployer ») : code 3, le remède dit de prendre une clé d'accès complet", async () => {
    const forbidden = { status: 403, json: { type: "https://hgdc.ch/problems/forbidden", title: "Refusé", status: 403, detail: "Cette clé ne peut pas faire ce geste." } }
    const { env } = await setup({ override: (req) => (req.method !== "GET" ? forbidden : undefined) })
    for (const args of [["add", "exemple.ch"], ["set", "exemple.ch", "--site"], ["remove", "exemple.ch", "--yes"], ["check", "exemple.ch"]]) {
      const out = await runCli(["domains", ...args, "--json"], { env })
      assert.equal(out.code, 3, args.join(" "))
      assert.match(onlyJson(out.stdout).error.remedy, /clé d'accès complet : `basalte login` puis choisis « Accès complet »/)
    }
    assert.equal((await runCli(["domains", "list"], { env })).code, 0, "une lecture reste permise")
  })

  it("domaine inconnu : 4", async () => {
    const { env } = await setup()
    for (const args of [["get", "inconnu.ch"], ["check", "inconnu.ch"], ["remove", "inconnu.ch", "--yes"]])
      assert.equal((await runCli(["domains", ...args], { env })).code, 4, args.join(" "))
  })

  it("remove sans --yes hors terminal : 2, la question nomme le domaine et dit que le site n'y répondra plus", async () => {
    const { server, env } = await setup()
    const out = await runCli(["domains", "remove", "exemple.ch", "--json"], { env })
    assert.equal(out.code, 2)
    assert.match(onlyJson(out.stdout).error.message, /Retirer exemple\.ch du projet \? Le site ne répondra plus sur exemple\.ch\. Confirme avec --yes/)
    assert.equal(server.calls.length, 0)
  })
})
