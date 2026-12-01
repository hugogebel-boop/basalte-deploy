// Canaux d'alerte et alertes entrantes (0.11.0), sur l'exécutable, contre la fausse API : texte et --json, secrets
// montrés une fois et absents de --debug, cible lue sur l'entrée standard et jamais répétée, essai qui dit où il part,
// confirmation de la rotation, 403 d'une clé « Lecture », 404, 422 champ par champ.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { CHANNEL_SECRET, HOOK_URL, INBOUND_SECRET } from "./fake-products.js"
import { assertWriteKeyRemedy, bodies, commandCases, onlyJson, runCli, statusSetup } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

const CHANNELS = "/api/v1/status/channels"
const INBOUND = "/api/v1/status/inbound"
const WEBHOOK = ["status", "channels", "add", "--name", "CI", "--kind", "webhook", "--target", "https://ci.exemple.ch/hooks/status"]

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  { args: ["status", "channels", "list"], path: CHANNELS, text: /^ch_1 +slack +Slack ops +hooks\.slack\.com\/••• +3 moniteurs\n$/, json: json({ data: [{ id: "ch_1", name: "Slack ops", kind: "slack", target: "hooks.slack.com/•••", verified: true, reminder_hours: 0, signed: false, monitor_count: 3 }] }), usage: ["status", "channels", "list", "ch_1"] },
  { args: WEBHOOK, path: CHANNELS, text: new RegExp(`^${CHANNEL_SECRET}\n$`), json: json({ id: "ch_2", secret: CHANNEL_SECRET }), usage: WEBHOOK.slice(0, -2) },
  { args: ["status", "channels", "remove", "ch_1", "--yes"], path: `${CHANNELS}/ch_1`, text: /^$/, json: json({ id: "ch_1" }), usage: ["status", "channels", "remove", "--yes"] },
  { args: ["status", "channels", "test", "ch_1"], path: [CHANNELS, `${CHANNELS}/ch_1/test`], text: /^$/, json: json({ id: "ch_1" }), usage: ["status", "channels", "test"] },
  { args: ["status", "channels", "deliveries", "ch_1"], path: `${CHANNELS}/ch_1/deliveries`, text: /^dl_1 +2026-11-30 10:00 +failed +monitor\.down +3 essais +Réponse 500 +Site en panne\n$/, json: json({ next_cursor: "c2" }), usage: ["status", "channels", "deliveries", "ch_1", "--cursor"] },
  { args: ["status", "inbound", "list"], path: INBOUND, text: /^in_1 +up +essai +signée +degraded_performance +60 s +Grafana prod\n$/, json: json({ data: [{ id: "in_1", name: "Grafana prod", status: "up", format: "generic", trial: true, signed: true, level: "degraded_performance", min_duration_seconds: 60, channel_ids: ["ch_1"] }] }), usage: ["status", "inbound", "list", "--limit", "2"] },
  {
    args: ["status", "inbound", "get", "in_1"],
    path: `${INBOUND}/in_1`,
    text: /^Identifiant +: in_1\n[\s\S]*Format +: générique\nMode +: essai : n'ouvre pas de panne\n[\s\S]*Canaux +: ch_1\n\nEn cours depuis 2026-11-30 10:00 : CPU haut\n2026-11-30 10:00 {2}HTTP 202 {2}trial {2}1 en alerte, 0 résolues {2}CPU haut\n$/,
    json: json({ level: "degraded_performance" }),
    usage: ["status", "inbound", "get"],
  },
  { args: ["status", "inbound", "add", "--name", "Outil"], path: INBOUND, text: new RegExp(`^${HOOK_URL}\n$`), json: json({ id: "in_2", hook_url: HOOK_URL }), usage: ["status", "inbound", "add", "--signed"] },
  { args: ["status", "inbound", "update", "in_1", "--live"], path: `${INBOUND}/in_1`, text: /^$/, json: json({ id: "in_1" }), usage: ["status", "inbound", "update", "in_1", "--pause", "--resume"] },
  { args: ["status", "inbound", "rotate", "in_1", "--address", "--yes"], path: `${INBOUND}/in_1/rotate`, text: new RegExp(`^${HOOK_URL}\n$`), json: json({ hook_url: HOOK_URL }), usage: ["status", "inbound", "rotate", "in_1", "--yes"] },
  { args: ["status", "inbound", "remove", "in_1", "--yes"], path: `${INBOUND}/in_1`, text: /^$/, json: json({ id: "in_1" }), usage: ["status", "inbound", "remove"] },
]

commandCases(CASES)

/** Ni stdout ni stderr ne portent `secret` ; avec `--debug`, stderr n'a que des lignes de trace. @param {{ stdout: string, stderr: string }} out @param {string} secret */
const nowhere = (out, secret) => assert.ok(!out.stdout.includes(secret) && !out.stderr.includes(secret), `${secret} montré`)

describe("status channels add", () => {
  it("webhook : le secret sur stdout seul, l'avertissement sur stderr, jamais dans --debug", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli([...WEBHOOK, "--debug"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, `${CHANNEL_SECRET}\n`)
    assert.match(out.stderr, /\[debug\] POST \/api\/v1\/status\/channels 200/)
    assert.match(out.stderr, /Secret ci-dessous : il ne sera plus montré, garde-le maintenant\./)
    assert.ok(!out.stderr.includes(CHANNEL_SECRET))
    assert.deepEqual(bodies(server, "POST", CHANNELS), [{ name: "CI", kind: "webhook", target: "https://ci.exemple.ch/hooks/status" }])
  })

  it("--target-stdin : la cible part du tube, sans le saut de ligne, et n'est jamais répétée ; --token-stdin pour ntfy", async () => {
    const { server, env } = await statusSetup()
    const target = "https://hooks.slack.com/services/T000/B000/secretduchemin"
    const out = await runCli(["status", "channels", "add", "--name", "Slack", "--kind", "slack", "--target-stdin", "--debug"], { env, input: `${target}\n` })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "ch_2\n")
    nowhere(out, "secretduchemin")
    const ntfy = await runCli(["status", "channels", "add", "--name", "Ntfy", "--kind", "ntfy", "--target", "https://ntfy.sh/ops", "--token-stdin"], { env, input: "tk_jeton\n" })
    assert.equal(ntfy.code, 0, ntfy.stderr)
    nowhere(ntfy, "tk_jeton")
    assert.deepEqual(bodies(server, "POST", CHANNELS), [
      { name: "Slack", kind: "slack", target },
      { name: "Ntfy", kind: "ntfy", target: "https://ntfy.sh/ops", token: "tk_jeton" },
    ])
  })

  it("cible absente, en double ou vide, deux valeurs sur l'entrée standard : 2, sans appel", async () => {
    const { server, env } = await statusSetup()
    const base = ["status", "channels", "add", "--name", "Slack", "--kind", "slack"]
    for (const [extra, input] of /** @type {[string[], string][]} */ ([[[], ""], [["--target", "x", "--target-stdin"], "y"], [["--target-stdin"], "\n"], [["--target-stdin", "--token-stdin"], "x"]]))
      assert.equal((await runCli([...base, ...extra], { env, input })).code, 2, extra.join(" "))
    assert.equal(server.calls.length, 0)
  })

  it("e-mail : l'identifiant, et la phrase qui demande la confirmation du destinataire ; type refusé : 5 champ par champ", async () => {
    const { env } = await statusSetup()
    const out = await runCli(["status", "channels", "add", "--name", "Astreinte", "--kind", "email", "--target", "astreinte@exemple.ch"], { env })
    assert.equal(out.stdout, "ch_2\n")
    assert.match(out.stderr, /le destinataire doit confirmer/)
    const bad = await runCli(["status", "channels", "add", "--name", "X", "--kind", "pigeon", "--target", "x"], { env })
    assert.equal(bad.code, 5)
    assert.match(bad.stderr, /- kind : Invalid option/)
  })
})

describe("status channels test", () => {
  it("dit où part l'alerte : type et cible masquée", async () => {
    const { env } = await statusSetup()
    const out = await runCli(["status", "channels", "test", "ch_1"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /Alerte de test envoyée sur « Slack ops »\. Destinataire : slack hooks\.slack\.com\/•••\./)
  })
})

describe("status inbound", () => {
  it("add --format glitchtip : le format part dans le corps ; absent, le serveur prend le générique", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "inbound", "add", "--name", "Erreurs", "--format", "glitchtip"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(bodies(server, "POST", INBOUND), [{ name: "Erreurs", format: "glitchtip" }])
  })

  it("add --signed : l'adresse puis le secret sur stdout, une fois, jamais dans --debug", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "inbound", "add", "--name", "Grafana", "--signed", "--level", "degraded_performance", "--min-duration-seconds", "120", "--channel-id", "ch_1", "--debug"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, `${HOOK_URL}\n${INBOUND_SECRET}\n`)
    assert.match(out.stderr, /Adresse et secret ci-dessous : ils ne seront plus montrés, garde-les maintenant\./)
    nowhere({ stdout: "", stderr: out.stderr }, INBOUND_SECRET)
    nowhere({ stdout: "", stderr: out.stderr }, "jetondelalerteentrante")
    assert.deepEqual(bodies(server, "POST", INBOUND), [{ name: "Grafana", channel_ids: ["ch_1"], signed: true, level: "degraded_performance", min_duration_seconds: 120 }])
  })

  it("rotate sans --yes hors terminal : 2, rien ne change ; sans --address ni --secret : 2", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "inbound", "rotate", "in_1", "--address", "--secret", "new", "--json"], { env })
    assert.equal(out.code, 2)
    assert.match(onlyJson(out.stdout).error.message, /Changer l'adresse actuelle et le secret actuel de l'alerte in_1 \?/)
    assert.equal((await runCli(["status", "inbound", "rotate", "in_1", "--yes"], { env })).code, 2)
    assert.equal((await runCli(["status", "inbound", "rotate", "in_1", "--secret", "vieux", "--yes"], { env })).code, 2)
    assert.equal(server.calls.length, 0)
  })

  it("rotate --secret none : la phrase seule, rien sur stdout ; --secret new : le secret seul", async () => {
    const { server, env } = await statusSetup()
    const none = await runCli(["status", "inbound", "rotate", "in_1", "--secret", "none", "--yes"], { env })
    assert.equal(none.code, 0, none.stderr)
    assert.equal(none.stdout, "")
    assert.match(none.stderr, /Secret retiré\./)
    const fresh = await runCli(["status", "inbound", "rotate", "in_1", "--secret", "new", "--yes", "--json"], { env })
    assert.equal(onlyJson(fresh.stdout).secret, INBOUND_SECRET)
    assert.deepEqual(bodies(server, "POST", `${INBOUND}/in_1/rotate`), [{ secret: "none" }, { secret: "new" }])
  })

  it("update : pause, délai ; 422 champ par champ", async () => {
    const { server, env } = await statusSetup()
    assert.equal((await runCli(["status", "inbound", "update", "in_1", "--pause", "--channel-id", "ch_1"], { env })).code, 0)
    assert.deepEqual(bodies(server, "PATCH", `${INBOUND}/in_1`), [{ channel_ids: ["ch_1"], paused: true }])
    const bad = await runCli(["status", "inbound", "update", "in_1", "--min-duration-seconds", "4000"], { env })
    assert.equal(bad.code, 5)
    assert.match(bad.stderr, /- min_duration_seconds : Too big/)
  })
})

describe("status channels et inbound : clé, introuvable", () => {
  it("clé « Lecture » : 3, le remède demande une clé « Écriture »", async () => {
    await assertWriteKeyRemedy([
      ["channels", "add", "--name", "CI", "--kind", "webhook", "--target", "https://ci.exemple.ch"],
      ["channels", "remove", "ch_1", "--yes"],
      ["inbound", "add", "--name", "Outil"],
      ["inbound", "rotate", "in_1", "--address", "--yes"],
      ["inbound", "remove", "in_1", "--yes"],
    ])
  })

  it("identifiant inconnu : 4", async () => {
    const { env } = await statusSetup()
    for (const args of [["inbound", "get", "in_9"], ["channels", "deliveries", "ch_9"], ["channels", "remove", "ch_9", "--yes"], ["inbound", "remove", "in_9", "--yes"]])
      assert.equal((await runCli(["status", ...args], { env })).code, 4, args.join(" "))
  })
})
