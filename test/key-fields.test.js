// Les champs que l'API par clé accepte et que la 0.14.0 ouvre en options : corps et requêtes reçus par la fausse API,
// erreurs d'usage (2) avant tout appel.

import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { describe, it } from "node:test"

import { api, bodies, cleanEnv, KEY, mailSetup, runCli, statusSetup } from "./helpers.js"

const BASE = ["mail", "send", "--to", "client@exemple.ch"]

describe("mail send : copies, modèle, étiquettes, en-têtes, pièces jointes, date", () => {
  it("chaque option part dans son champ de l'API", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
    const file = `${env.XDG_CONFIG_HOME}/devis.pdf`
    await writeFile(file, "%PDF-1.7")
    const args = [
      ...BASE,
      "--from", "bonjour@exemple.ch",
      "--subject", "Devis",
      "--text", "Bonjour",
      "--cc", "a@exemple.ch", "--cc", "b@exemple.ch",
      "--bcc", "c@exemple.ch",
      "--tag", "campagne=devis", "--tag", "client=c-42",
      "--header", "X-Entity-Ref-ID: 123:45",
      "--attach", file,
      "--scheduled-at", "2026-12-02T09:00:00+01:00",
    ]
    const sent = await runCli(args, { env })
    assert.equal(sent.code, 0, sent.stderr)
    assert.deepEqual(bodies(server, "POST", "/api/v1/mail/emails"), [
      {
        from: "bonjour@exemple.ch",
        to: ["client@exemple.ch"],
        subject: "Devis",
        text: "Bonjour",
        cc: ["a@exemple.ch", "b@exemple.ch"],
        bcc: ["c@exemple.ch"],
        tags: [{ name: "campagne", value: "devis" }, { name: "client", value: "c-42" }],
        headers: { "X-Entity-Ref-ID": "123:45" },
        attachments: [{ filename: "devis.pdf", content: Buffer.from("%PDF-1.7").toString("base64") }],
        scheduled_at: "2026-12-02T09:00:00+01:00",
      },
    ])
  })

  it("--template : ni --from ni --subject requis, --var en variables", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
    const sent = await runCli([...BASE, "--template", "tpl_1", "--var", "prenom=Anne", "--var", "lien=https://x.ch/?a=b"], { env })
    assert.equal(sent.code, 0, sent.stderr)
    assert.deepEqual(bodies(server, "POST", "/api/v1/mail/emails"), [
      { to: ["client@exemple.ch"], template: { id: "tpl_1", variables: { prenom: "Anne", lien: "https://x.ch/?a=b" } } },
    ])
  })

  it("refus d'usage (2), sans appel : modèle et contenu, --var sans modèle, en-tête ou paire illisible, --batch mêlé", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
    const full = [...BASE, "--from", "a@exemple.ch", "--subject", "S"]
    for (const args of [
      [...BASE, "--template", "tpl_1", "--text", "Bonjour"],
      [...full, "--text", "x", "--var", "a=b"],
      [...full, "--text", "x", "--header", "Sans deux-points"],
      [...full, "--text", "x", "--tag", "sansegal"],
      [...full, "--text", "x", "--attach", `${env.XDG_CONFIG_HOME}/absent.pdf`],
      ["mail", "send", "--batch", "lot.json", "--template", "tpl_1"],
      ["mail", "send", "--batch", "lot.json", "--cc", "a@exemple.ch"],
    ]) {
      const out = await runCli(args, { env })
      assert.equal(out.code, 2, args.join(" "))
    }
    assert.equal(server.calls.length, 0)
  })

  it("pièces jointes au-delà de 40 Mo une fois encodées : 2, avant l'envoi", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
    const file = `${env.XDG_CONFIG_HOME}/gros.bin`
    await writeFile(file, Buffer.alloc(30_000_001))
    const out = await runCli([...BASE, "--from", "a@exemple.ch", "--subject", "S", "--text", "x", "--attach", file], { env })
    assert.equal(out.code, 2)
    assert.match(out.stderr, /Pièces jointes trop lourdes : 40.1 Mo une fois encodées, 40 Mo au plus par e-mail\./)
    assert.equal(server.calls.length, 0)
  })
})

describe("listes d'E-mails : --before", () => {
  it("part en `before` sur les e-mails, les contacts, les listes, les campagnes ; avec --after : 2", async () => {
    const { server, env } = await mailSetup()
    /** @type {[string[], string][]} */
    const lists = [
      [["mail", "list"], "/api/v1/mail/emails"],
      [["mail", "contacts", "list"], "/api/v1/mail/contacts"],
      [["mail", "lists", "list"], "/api/v1/mail/lists"],
      [["mail", "broadcasts", "list"], "/api/v1/mail/broadcasts"],
    ]
    for (const [args, path] of lists) {
      const out = await runCli([...args, "--before", "x_1", "--limit", "5"], { env })
      assert.equal(out.code, 0, out.stderr)
      const call = server.calls.at(-1)
      assert.equal(call?.path, path)
      assert.deepEqual(Object.fromEntries(call?.query ?? []), { limit: "5", before: "x_1" })
      const both = await runCli([...args, "--before", "x_1", "--after", "x_2"], { env })
      assert.equal(both.code, 2, args.join(" "))
    }
    assert.equal(server.calls.length, 4)
  })
})

describe("status incidents et maintenances list : --search, --test", () => {
  it("partent en `q` et `test`", async () => {
    const { server, env } = await statusSetup()
    for (const kind of ["incidents", "maintenances"]) {
      const out = await runCli(["status", kind, "list", "--search", "panne", "--test", "real"], { env })
      assert.equal(out.code, 0, out.stderr)
      const call = server.calls.at(-1)
      assert.equal(call?.path, `/api/v1/status/${kind}`)
      assert.deepEqual(Object.fromEntries(call?.query ?? []), { q: "panne", test: "real" })
    }
  })
})

describe("status inbound : --quiet-seconds", () => {
  it("part en `quiet_seconds` à la création et à la mise à jour ; get le montre pour GlitchTip", async () => {
    const { server, env } = await statusSetup({
      override: (req) =>
        req.method === "GET" && req.path === "/api/v1/status/inbound/in_1"
          ? { status: 200, json: { id: "in_1", name: "Erreurs", status: "up", format: "glitchtip", trial: false, signed: false, level: "partial_outage", min_duration_seconds: 60, quiet_seconds: 1800, channel_ids: [], open_alerts: [], messages: [] } }
          : undefined,
    })
    assert.equal((await runCli(["status", "inbound", "add", "--name", "Erreurs", "--format", "glitchtip", "--quiet-seconds", "1800"], { env })).code, 0)
    assert.deepEqual(bodies(server, "POST", "/api/v1/status/inbound"), [{ name: "Erreurs", format: "glitchtip", quiet_seconds: 1800 }])
    assert.equal((await runCli(["status", "inbound", "update", "in_1", "--quiet-seconds", "600"], { env })).code, 0)
    assert.deepEqual(bodies(server, "PATCH", "/api/v1/status/inbound/in_1"), [{ quiet_seconds: 600 }])
    const got = await runCli(["status", "inbound", "get", "in_1"], { env })
    assert.equal(got.code, 0, got.stderr)
    assert.match(got.stdout, /Silence +: 1800 s sans message clôt l'alerte\n/)
  })
})

describe("effacer une valeur : un texte vide envoie null", () => {
  it("status monitors update --keyword, --external-id, --cron ; mail broadcasts update --list-id", async () => {
    const status = await statusSetup()
    const out = await runCli(["status", "monitors", "update", "mon_1", "--keyword", "", "--external-id", "", "--cron", ""], { env: status.env })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(bodies(status.server, "PATCH", "/api/v1/status/monitors/mon_1"), [{ keyword: null, external_id: null, heartbeat: { cron: null } }])
    const mail = await mailSetup()
    const draft = await runCli(["mail", "broadcasts", "update", "bc_1", "--list-id", ""], { env: mail.env })
    assert.equal(draft.code, 0, draft.stderr)
    assert.deepEqual(bodies(mail.server, "PATCH", "/api/v1/mail/broadcasts/bc_1"), [{ list_id: null }])
  })
})
