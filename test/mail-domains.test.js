// Les domaines d'envoi d'E-mails (0.10.0), sur l'exécutable, contre la fausse API : texte et --json, table des
// enregistrements, `verify` et son code, --wait jusqu'à « verified », « failed » ou au délai, 403 d'une clé d'envoi,
// 404, confirmation du retrait.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { MAIL_DOMAIN, MAIL_VERIFIED } from "./fake-products.js"
import { assertFullKeyRemedy, bodies, cleanEnv, commandCases, mailSetup, onlyJson, runCli } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

const DOMAINS = "/api/v1/mail/domains"

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  { args: ["mail", "domains", "list"], path: DOMAINS, text: /^envoi\.exemple\.ch +pending +1\/3 requis ok +md_1\n$/, json: json({ data: [MAIL_DOMAIN] }), usage: ["mail", "domains", "list", "x"] },
  {
    args: ["mail", "domains", "get", "md_1"],
    path: `${DOMAINS}/md_1`,
    text: /^Domaine +: envoi\.exemple\.ch\nIdentifiant +: md_1\nÉtat +: pending\n[\s\S]*\n\nRÔLE +TYPE +NOM +VALEUR +PRIORITÉ +REQUIS +ÉTAT\npropriété +TXT +_amazonses\.envoi\.exemple\.ch +abc123 +requis +en attente\n/,
    json: json({ id: "md_1", status: "pending" }),
    usage: ["mail", "domains", "get"],
  },
  { args: ["mail", "domains", "add", "envoi.exemple.ch"], path: DOMAINS, text: /^RÔLE +TYPE/, json: json({ name: "envoi.exemple.ch", status: "pending" }), usage: ["mail", "domains", "add"] },
  { args: ["mail", "domains", "remove", "envoi.exemple.ch", "--yes"], path: `${DOMAINS}/envoi.exemple.ch`, text: /^$/, json: json({ id: "md_1", deleted: true }), usage: ["mail", "domains", "remove", "--yes"] },
]

commandCases(CASES)

const VERIFY = `${DOMAINS}/envoi.exemple.ch/verify`

/** Une vérification qui rend `pending` `pendingRounds` fois, puis `last`. @param {number} pendingRounds */
const verifies = (pendingRounds, last = /** @type {unknown} */ (MAIL_VERIFIED)) => {
  let round = 0
  return mailSetup({ override: (req) => (req.method === "POST" && req.path === VERIFY ? { json: round++ < pendingRounds ? MAIL_DOMAIN : last } : undefined) })
}

describe("mail domains add", () => {
  it("écrit les enregistrements à créer, alignés, priorité du MX, requis ou facultatif ; la suite sur stderr", async () => {
    const { server, env } = await mailSetup()
    const out = await runCli(["mail", "domains", "add", "envoi.exemple.ch"], { env })
    assert.equal(out.code, 0, out.stderr)
    const lines = out.stdout.trimEnd().split("\n")
    assert.equal(lines.length, 5)
    assert.match(lines[3] ?? "", /^MX +MX +bounce\.envoi\.exemple\.ch +feedback-smtp\.eu-central-2\.amazonses\.com +10 +requis +en attente$/)
    assert.match(lines[4] ?? "", /^DMARC +TXT +_dmarc\.envoi\.exemple\.ch +v=DMARC1; p=none; +facultatif +erreur$/)
    assert.match(lines[2] ?? "", /^DKIM +CNAME .* requis +ok$/)
    // Les colonnes tombent au même endroit sur chaque ligne.
    assert.equal(new Set(lines.map((line) => line.search(/ {2}(TYPE|TXT|CNAME|MX) /))).size, 1)
    assert.match(out.stderr, /Crée ces enregistrements chez ton fournisseur DNS, puis lance `basalte mail domains verify envoi\.exemple\.ch --wait`\./)
    assert.deepEqual(bodies(server, "POST", DOMAINS), [{ name: "envoi.exemple.ch" }])
  })

  it("un domaine rendu déjà vérifié (mode test de SES) : dit qu'il est prêt, ne demande rien à créer", async () => {
    const { env } = await mailSetup({ override: (req) => (req.method === "POST" && req.path === DOMAINS ? { json: MAIL_VERIFIED } : undefined) })
    const out = await runCli(["mail", "domains", "add", "envoi.exemple.ch"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /envoi\.exemple\.ch est déjà vérifié : tu peux envoyer depuis ce domaine\./)
    assert.doesNotMatch(out.stderr, /Crée ces enregistrements/)
  })
})

describe("mail domains verify", () => {
  it("code 1 tant que le domaine n'est pas vérifié, état de chaque enregistrement ; code 0 une fois vérifié", async () => {
    const { env } = await mailSetup()
    const pending = await runCli(["mail", "domains", "verify", "envoi.exemple.ch"], { env })
    assert.equal(pending.code, 1)
    assert.match(pending.stdout, /^État +: pending$/m)
    assert.match(pending.stdout, /^propriété +TXT .* en attente$/m)
    const done = await verifies(0)
    const ok = await runCli(["mail", "domains", "verify", "envoi.exemple.ch", "--json"], { env: done.env })
    assert.equal(ok.code, 0, ok.stderr)
    assert.equal(onlyJson(ok.stdout).verified_at, "2026-11-30T10:10:00.000Z")
  })

  it("--wait : relance la vérification jusqu'à « verified », code 0", async () => {
    const { server, env } = await verifies(2)
    const out = await runCli(["mail", "domains", "verify", "envoi.exemple.ch", "--wait", "--interval", "0.01"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /envoi\.exemple\.ch : pending, 1\/3 requis ok\n/)
    assert.match(out.stdout, /^État +: verified$/m)
    assert.equal(server.calls.filter((call) => call.path === VERIFY).length, 3)
  })

  it("--wait au délai dépassé : code 1, wait_timeout ; « failed » arrête l'attente, code 1", async () => {
    const { env } = await verifies(1000)
    const late = await runCli(["mail", "domains", "verify", "envoi.exemple.ch", "--wait", "--interval", "0.02", "--timeout", "0.1", "--json"], { env })
    assert.equal(late.code, 1)
    const error = onlyJson(late.stdout).error
    assert.equal(error.code, "wait_timeout")
    assert.match(error.message, /envoi\.exemple\.ch toujours pending après 0\.1 s/)
    assert.match(error.remedy, /basalte mail domains verify envoi\.exemple\.ch --wait/)
    const failed = await verifies(1, { ...MAIL_DOMAIN, status: "failed", error: "Domaine refusé par SES." })
    const out = await runCli(["mail", "domains", "verify", "envoi.exemple.ch", "--wait", "--interval", "0.01"], { env: failed.env })
    assert.equal(out.code, 1)
    assert.match(out.stdout, /^Erreur +: Domaine refusé par SES\.$/m)
  })

  it("l'intervalle par défaut laisse au serveur ses 5 s entre deux contrôles", async () => {
    const help = await runCli(["mail", "domains", "verify", "--help"], { env: await cleanEnv() })
    assert.match(help.stdout, /--interval .*\(défaut : 10\)/)
    assert.match(help.stdout, /Code 0 si le domaine est vérifié, 1 sinon\./)
  })
})

describe("mail domains : clé d'envoi, confirmation, introuvable", () => {
  it("chaque commande : code 3, le remède demande une clé d'E-mails d'accès complet", async () => {
    await assertFullKeyRemedy([["domains", "list"], ["domains", "get", "md_1"], ["domains", "add", "envoi.exemple.ch"], ["domains", "verify", "md_1"], ["domains", "remove", "md_1", "--yes"]])
  })

  it("domains remove sans --yes hors terminal : 2, la question dit que plus rien ne partira du domaine", async () => {
    const { server, env } = await mailSetup()
    const out = await runCli(["mail", "domains", "remove", "envoi.exemple.ch", "--json"], { env })
    assert.equal(out.code, 2)
    assert.match(onlyJson(out.stdout).error.message, /Retirer le domaine d'envoi envoi\.exemple\.ch \? Les e-mails ne pourront plus partir de ce domaine\./)
    assert.equal(server.calls.length, 0)
  })

  it("domaine inconnu : 4", async () => {
    const { env } = await mailSetup()
    for (const args of [["get", "inconnu.ch"], ["verify", "inconnu.ch"], ["remove", "inconnu.ch", "--yes"]])
      assert.equal((await runCli(["mail", "domains", ...args], { env })).code, 4, args.join(" "))
  })
})
