// Les familles `mail` et `status`, sur l'exécutable, contre la fausse API : succès en texte et en JSON, option
// manquante (2), refus de l'API (5), limite de débit (6), clé du module.

import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { describe, it } from "node:test"

import { api, cleanEnv, KEY, onlyJson, runCli } from "./helpers.js"

const SEND = ["mail", "send", "--from", "bonjour@exemple.ch", "--to", "client@exemple.ch", "--subject", "Devis", "--text", "Bonjour"]

/**
 * Une commande : ses arguments, le chemin qu'elle appelle, ce que montre sa sortie texte, ce que rend son JSON, et
 * une ligne de commande fautive (option manquante, argument absent ou valeur sans option).
 * @type {Array<{ args: string[], path: string, text: RegExp, json: (result: any) => void, usage: string[] }>}
 */
const CASES = [
  {
    args: SEND,
    path: "/api/v1/mail/emails",
    text: /^em_1\n$/,
    json: (result) => assert.deepEqual(result, { ok: true, id: "em_1" }),
    usage: SEND.filter((arg) => arg !== "--subject" && arg !== "Devis"),
  },
  {
    args: ["mail", "list", "--limit", "1"],
    path: "/api/v1/mail/emails",
    text: /^em_1 +2026-11-30T10:00:00\.000Z +delivered +client@exemple\.ch +Devis\n$/,
    json: (result) => assert.equal(result.data[0].id, "em_1"),
    usage: ["mail", "list", "--limit"],
  },
  {
    args: ["mail", "get", "em_1"],
    path: "/api/v1/mail/emails/em_1",
    text: /État +: delivered\n[\s\S]*Objet +: Devis\n\nBonjour\n$/,
    json: (result) => assert.equal(result.html, "<p>Bonjour</p>"),
    usage: ["mail", "get"],
  },
  {
    args: ["status", "monitors", "list"],
    path: "/api/v1/status/monitors",
    text: /^mon_1 +up +http +Site +https:\/\/exemple\.ch\n$/,
    json: (result) => assert.equal(result.data[0].status, "up"),
    usage: ["status", "monitors", "list", "--cursor"],
  },
  {
    args: ["status", "monitors", "pause", "mon_1"],
    path: "/api/v1/status/monitors/mon_1/pause",
    text: /^$/,
    json: (result) => assert.deepEqual(result, { ok: true, id: "mon_1", message: "Moniteur en pause." }),
    usage: ["status", "monitors", "pause"],
  },
  {
    args: ["status", "monitors", "resume", "mon_1"],
    path: "/api/v1/status/monitors/mon_1/resume",
    text: /^$/,
    json: (result) => assert.equal(result.message, "Surveillance reprise."),
    usage: ["status", "monitors", "resume", "mon_1", "mon_2"],
  },
  {
    args: ["status", "incidents", "list", "--state", "open"],
    path: "/api/v1/status/incidents",
    text: /^inc_1 +investigating +minor +Statut +Lenteurs\n$/,
    json: (result) => assert.equal(result.next_cursor, "c2"),
    usage: ["status", "incidents", "list", "--state"],
  },
]

const REFUSAL = { status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Refusé par la fausse API." } }

for (const { args, path, text, json, usage } of CASES) {
  describe(`basalte ${args.slice(0, args[0] === "mail" ? 2 : 3).join(" ")}`, () => {
    it("texte et --json, sans jamais montrer la clé", async () => {
      const server = await api()
      const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
      const human = await runCli(args, { env })
      assert.equal(human.code, 0, human.stderr)
      assert.match(human.stdout, text)
      const machine = await runCli([...args, "--json"], { env })
      assert.equal(machine.code, 0, machine.stderr)
      json(onlyJson(machine.stdout))
      assert.deepEqual([...new Set(server.calls.map((call) => call.path))], [path])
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
      const server = await api({ override: (req) => (req.path === path ? REFUSAL : undefined) })
      const { code, stdout } = await runCli([...args, "--json"], { env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api }) })
      assert.equal(code, 5)
      const error = onlyJson(stdout).error
      assert.equal(error.code, "validation_failed")
      assert.match(error.message, /Refusé par la fausse API/)
    })
  })
}

describe("mail send : contenu et idempotence", () => {
  it("lit --html-file, répète --to, transmet Idempotency-Key ; refuse --html avec --html-file (2)", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
    const file = `${env.XDG_CONFIG_HOME}/mail.html`
    await writeFile(file, "<p>Bonjour</p>")
    const base = ["mail", "send", "--from", "a@exemple.ch", "--to", "b@exemple.ch", "--to", "c@exemple.ch", "--subject", "S"]
    const sent = await runCli([...base, "--html-file", file, "--idempotency-key", "k-1"], { env })
    assert.equal(sent.code, 0, sent.stderr)
    const [call] = server.calls
    assert.deepEqual(JSON.parse(String(call?.body)), { from: "a@exemple.ch", to: ["b@exemple.ch", "c@exemple.ch"], subject: "S", html: "<p>Bonjour</p>" })
    assert.equal(call?.idempotency, "k-1")
    assert.equal((await runCli([...base, "--html", "x", "--html-file", file], { env })).code, 2)
    assert.equal((await runCli(base, { env })).code, 2, "sans contenu")
    assert.equal((await runCli([...base, "--html-file", `${file}.absent`], { env })).code, 2)
  })

  it("sans --idempotency-key : une clé tirée, la même à chaque essai, donc un 503 se rejoue ; rien de plus affiché", async () => {
    let posts = 0
    const server = await api({
      override: (req) => (req.method === "POST" && ++posts === 1 ? { status: 503, json: { status: 503, title: "Indisponible" } } : undefined),
    })
    const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
    const sent = await runCli(SEND, { env })
    assert.equal(sent.code, 0, sent.stderr)
    assert.equal(sent.stdout, "em_1\n")
    assert.equal(sent.stderr, "")
    const keys = server.calls.map((call) => call.idempotency)
    assert.equal(keys.length, 2)
    assert.match(String(keys[0]), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.equal(keys[1], keys[0])
    await runCli(SEND, { env })
    assert.notEqual(server.calls[2]?.idempotency, keys[0], "une clé par envoi")
  })
})

describe("clé et limites", () => {
  it("la clé du module passe avant BASALTE_TOKEN ; sans clé : 3", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_TOKEN: "hgdc_host_autre", BASALTE_MAIL_TOKEN: KEY, BASALTE_API: server.api })
    assert.equal((await runCli(["mail", "list"], { env })).code, 0)
    assert.equal((await runCli(["status", "monitors", "list"], { env })).code, 3, "BASALTE_TOKEN refusée par Surveillance")
    const none = await runCli(["status", "monitors", "list", "--json"], { env: await cleanEnv({ BASALTE_API: server.api }) })
    assert.equal(none.code, 3)
    assert.match(onlyJson(none.stdout).error.remedy, /BASALTE_STATUS_TOKEN/)
  })

  it("429 au Retry-After trop long : 6 tout de suite, le délai dans le remède", async () => {
    const server = await api({ override: () => ({ status: 429, json: { title: "Trop de requêtes", status: 429 }, headers: { "retry-after": "120" } }) })
    const { code, stdout } = await runCli(["mail", "list", "--json"], { env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api }) })
    assert.equal(code, 6)
    assert.match(onlyJson(stdout).error.remedy, /réessaie dans 120 s \(Retry-After\)/)
    assert.equal(server.calls.length, 1)
  })

  it("famille incomplète : usage (2), avec les commandes proches", async () => {
    const { code, stderr } = await runCli(["status", "monitors"], { env: await cleanEnv() })
    assert.equal(code, 2)
    assert.match(stderr, /status monitors list, status monitors pause, status monitors resume/)
  })
})
