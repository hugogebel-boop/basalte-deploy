// Les commandes de la 0.8.0, une par route de l'API par clé que la CLI n'appelait pas : sur l'exécutable, contre la
// fausse API. Texte et --json, ligne fautive, refus (table) ; puis corps envoyés, pagination, 404, 422 champ par champ,
// confirmation refusée, secret montré une fois.

import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { describe, it } from "node:test"

import { PING_URL, SIGNING_SECRET } from "./fake-products.js"
import { api, cleanEnv, commandCases, KEY, onlyJson, runCli } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  // E-mails : e-mails programmés.
  { args: ["mail", "cancel", "em_1"], path: "/api/v1/mail/emails/em_1/cancel", text: /^$/, json: json({ ok: true, id: "em_1" }), usage: ["mail", "cancel"] },
  { args: ["mail", "reschedule", "em_1", "--at", "2026-12-01T09:00:00+01:00"], path: "/api/v1/mail/emails/em_1", text: /^$/, json: json({ id: "em_1" }), usage: ["mail", "reschedule", "em_1"] },
  // Contacts et listes.
  { args: ["mail", "contacts", "list", "--limit", "1"], path: "/api/v1/mail/contacts", text: /^ct_1 +subscribed +anne@exemple\.ch +Anne Martin\n$/, json: json({ next_cursor: "c2", has_more: true }), usage: ["mail", "contacts", "list", "--after"] },
  { args: ["mail", "contacts", "get", "ct_1"], path: "/api/v1/mail/contacts/ct_1", text: /^Identifiant : ct_1\nAdresse +: anne@exemple\.ch\n[\s\S]*\n\nentreprise = Exemple\n$/, json: json({ email: "anne@exemple.ch" }), usage: ["mail", "contacts", "get"] },
  { args: ["mail", "contacts", "add", "--email", "anne@exemple.ch"], path: "/api/v1/mail/contacts", text: /^ct_1\n$/, json: json({ id: "ct_1" }), usage: ["mail", "contacts", "add", "--first-name", "Anne"] },
  { args: ["mail", "contacts", "update", "ct_1", "--last-name", "Martin"], path: "/api/v1/mail/contacts/ct_1", text: /^$/, json: json({ id: "ct_1" }), usage: ["mail", "contacts", "update", "ct_1"] },
  { args: ["mail", "contacts", "remove", "ct_1", "--yes"], path: "/api/v1/mail/contacts/ct_1", text: /^$/, json: json({ deleted: true }), usage: ["mail", "contacts", "remove", "--yes"] },
  { args: ["mail", "lists", "list"], path: "/api/v1/mail/lists", text: /^li_1 +120 contacts +Clients\n$/, json: json({ next_cursor: "c2" }), usage: ["mail", "lists", "list", "--limit"] },
  { args: ["mail", "lists", "add", "--name", "Lettre"], path: "/api/v1/mail/lists", text: /^li_2\n$/, json: json({ id: "li_2", name: "Lettre" }), usage: ["mail", "lists", "add"] },
  // Modèles et campagnes.
  { args: ["mail", "templates", "list"], path: "/api/v1/mail/templates", text: /^tp_1 +2026-11-02T10:00:00\.000Z +Bienvenue +Bienvenue \{\{prenom\}\}\n$/, json: json({ has_more: true }), usage: ["mail", "templates", "list", "--after"] },
  { args: ["mail", "templates", "get", "tp_1"], path: "/api/v1/mail/templates/tp_1", text: /Variables +: prenom \(défaut : toi\)\n[\s\S]*\n\nBonjour \{\{prenom\}\}\n$/, json: json({ html: "<p>Bonjour</p>" }), usage: ["mail", "templates", "get"] },
  { args: ["mail", "broadcasts", "list"], path: "/api/v1/mail/broadcasts", text: /^bc_1 +draft +Nouveautés\n$/, json: json({ next_cursor: "c2" }), usage: ["mail", "broadcasts", "list", "--limit"] },
  { args: ["mail", "broadcasts", "get", "bc_1"], path: "/api/v1/mail/broadcasts/bc_1", text: /État +: draft\nListe +: li_1\n[\s\S]*Objet +: Nouveautés\n/, json: json({ status: "draft" }), usage: ["mail", "broadcasts", "get"] },
  { args: ["mail", "broadcasts", "create", "--from", "bonjour@exemple.ch", "--subject", "Nouveautés", "--list-id", "li_1", "--html", "<p>x</p>"], path: "/api/v1/mail/broadcasts", text: /^bc_1\n$/, json: json({ id: "bc_1" }), usage: ["mail", "broadcasts", "create", "--subject"] },
  { args: ["mail", "broadcasts", "send", "bc_1", "--yes"], path: ["/api/v1/mail/broadcasts/bc_1", "/api/v1/mail/lists", "/api/v1/mail/broadcasts/bc_1/send"], text: /^$/, json: json({ id: "bc_1" }), usage: ["mail", "broadcasts", "send", "--yes"] },
  { args: ["mail", "broadcasts", "cancel", "bc_1"], path: "/api/v1/mail/broadcasts/bc_1/cancel", text: /^$/, json: json({ id: "bc_1" }), usage: ["mail", "broadcasts", "cancel"] },
  // Webhooks.
  { args: ["mail", "webhooks", "list"], path: "/api/v1/mail/webhooks", text: /^wh_1 +enabled +https:\/\/exemple\.ch\/hooks +email\.bounced,email\.complained\n$/, json: json({ has_more: false }), usage: ["mail", "webhooks", "list", "x"] },
  { args: ["mail", "webhooks", "get", "wh_1"], path: "/api/v1/mail/webhooks/wh_1", text: /Secret +: …c0de\n/, json: json({ signing_secret_last4: "c0de" }), usage: ["mail", "webhooks", "get"] },
  { args: ["mail", "webhooks", "add", "--endpoint", "https://exemple.ch/hooks", "--event", "email.bounced"], path: "/api/v1/mail/webhooks", text: new RegExp(`^${SIGNING_SECRET}\n$`), json: json({ id: "wh_1", signing_secret: SIGNING_SECRET }), usage: ["mail", "webhooks", "add", "--endpoint", "https://exemple.ch/hooks"] },
  { args: ["mail", "webhooks", "update", "wh_1", "--status", "disabled"], path: "/api/v1/mail/webhooks/wh_1", text: /^$/, json: json({ id: "wh_1" }), usage: ["mail", "webhooks", "update", "wh_1"] },
  { args: ["mail", "webhooks", "remove", "wh_1", "--yes"], path: "/api/v1/mail/webhooks/wh_1", text: /^$/, json: json({ deleted: true }), usage: ["mail", "webhooks", "remove"] },
  // Surveillance.
  { args: ["status", "monitors", "get", "mon_1"], path: "/api/v1/status/monitors/mon_1", text: /État +: up depuis 2026-11-01T00:00:00\.000Z\n[\s\S]*Statuts attendus +: 2xx\n[\s\S]*Dispo\. 30 j +: 99\.95 %\n/, json: json({ outages_90d: 1 }), usage: ["status", "monitors", "get"] },
  { args: ["status", "monitors", "create", "--name", "Site", "--url", "https://exemple.ch"], path: "/api/v1/status/monitors", text: /^mon_2\n$/, json: json({ id: "mon_2", message: "Moniteur créé." }), usage: ["status", "monitors", "create", "--url", "https://exemple.ch"] },
  { args: ["status", "monitors", "update", "mon_1", "--interval-seconds", "300"], path: "/api/v1/status/monitors/mon_1", text: /^$/, json: json({ message: "Moniteur mis à jour." }), usage: ["status", "monitors", "update", "mon_1", "--interval-seconds", "cinq"] },
  { args: ["status", "monitors", "delete", "mon_1", "--yes"], path: "/api/v1/status/monitors/mon_1", text: /^$/, json: json({ message: "Moniteur supprimé." }), usage: ["status", "monitors", "delete"] },
  { args: ["status", "pages", "list"], path: "/api/v1/status/pages", text: /^pg_1 +publiée +abonnements +Statut +https:\/\/status\.hgdc\.ch\/exemple\n$/, json: json({ data: [{ id: "pg_1", name: "Statut", url: "https://status.hgdc.ch/exemple", published: true, subscriptions_enabled: true, hidden_components: 0, components: [{ id: "cmp_1", name: "Site", group: null }] }] }), usage: ["status", "pages", "list", "pg_1"] },
  { args: ["status", "incidents", "get", "inc_1"], path: "/api/v1/status/incidents/inc_1", text: /Composants +: Site \(degraded_performance\)\n[\s\S]*\n\n2026-11-30T09:00:00\.000Z {2}investigating {2}upd_1\n {2}Nous regardons\.\n$/, json: json({ merged_into: null }), usage: ["status", "incidents", "get"] },
  { args: ["status", "incidents", "create", "--page-id", "pg_1", "--title", "Lenteurs", "--status", "investigating", "--body", "Nous regardons."], path: "/api/v1/status/incidents", text: /^$/, json: json({ id: "inc_2" }), usage: ["status", "incidents", "create", "--page-id", "pg_1", "--title", "Lenteurs", "--status", "investigating"] },
  { args: ["status", "incidents", "update", "inc_1", "--status", "identified", "--body", "Cause trouvée."], path: "/api/v1/status/incidents/inc_1/updates", text: /^$/, json: json({ message: "Mise à jour publiée." }), usage: ["status", "incidents", "update", "inc_1", "--body", "x"] },
  { args: ["status", "incidents", "resolve", "inc_1", "--body", "Résolu."], path: "/api/v1/status/incidents/inc_1/resolve", text: /^$/, json: json({ message: "Incident résolu." }), usage: ["status", "incidents", "resolve", "inc_1"] },
  { args: ["status", "maintenances", "list"], path: "/api/v1/status/maintenances", text: /^inc_3 +scheduled +Statut +Migration\n$/, json: json({ next_cursor: "c2" }), usage: ["status", "maintenances", "list", "--cursor"] },
  { args: ["status", "maintenances", "create", "--page-id", "pg_1", "--title", "Migration", "--body", "Coupure.", "--starts-at", "2026-12-01T22:00:00+01:00", "--ends-at", "2026-12-01T23:00:00+01:00"], path: "/api/v1/status/maintenances", text: /^$/, json: json({ id: "inc_3" }), usage: ["status", "maintenances", "create", "--page-id", "pg_1", "--title", "Migration", "--body", "Coupure."] },
  // Déploiements.
  { args: ["projects", "get", "--project", "site"], path: "", text: /^Identifiant +: prj_1\nSlug +: site\nNom +: site\nNode +: 24\.x\nBranche de production : main\n$/, json: json({ slug: "site", productionBranch: "main" }), usage: ["projects", "get", "site"] },
]

commandCases(CASES)

/** Une fausse API et l'environnement qui y mène. @param {Parameters<typeof api>[0]} [options] */
async function setup(options) {
  const server = await api(options)
  return { server, env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api }) }
}

/** Le corps JSON du dernier appel à `path`. @param {{ calls: { path: string, body: Buffer }[] }} server @param {string} path */
const sent = (server, path) => JSON.parse(String(server.calls.filter((call) => call.path === path).at(-1)?.body))

describe("corps envoyés : noms de champs de l'API", () => {
  it("contacts add et update, lists, broadcasts create, reschedule", async () => {
    const { server, env } = await setup()
    await runCli(["mail", "contacts", "add", "--email", "a@exemple.ch", "--first-name", "Anne", "--property", "ville=Morges", "--property", "code=1110", "--list", "li_1", "--unsubscribed"], { env })
    assert.deepEqual(sent(server, "/api/v1/mail/contacts"), { email: "a@exemple.ch", first_name: "Anne", unsubscribed: true, properties: { ville: "Morges", code: "1110" }, list_ids: ["li_1"] })
    await runCli(["mail", "contacts", "update", "ct_1", "--subscribed"], { env })
    assert.deepEqual(sent(server, "/api/v1/mail/contacts/ct_1"), { unsubscribed: false })
    assert.equal((await runCli(["mail", "contacts", "update", "ct_1", "--subscribed", "--unsubscribed"], { env })).code, 2)
    assert.equal((await runCli(["mail", "contacts", "add", "--email", "a@exemple.ch", "--property", "sans-egal"], { env })).code, 2)
    await runCli(["mail", "broadcasts", "create", "--template-id", "tp_1", "--list-id", "li_1", "--preview-text", "Aperçu"], { env })
    assert.deepEqual(sent(server, "/api/v1/mail/broadcasts"), { preview_text: "Aperçu", template_id: "tp_1", list_id: "li_1" })
    await runCli(["mail", "reschedule", "em_1", "--at", "2026-12-01T09:00:00+01:00"], { env })
    assert.deepEqual(sent(server, "/api/v1/mail/emails/em_1"), { scheduled_at: "2026-12-01T09:00:00+01:00" })
    await runCli(["mail", "webhooks", "update", "wh_1", "--event", "email.sent", "--event", "email.opened"], { env })
    assert.deepEqual(sent(server, "/api/v1/mail/webhooks/wh_1"), { events: ["email.sent", "email.opened"] })
  })

  it("monitors create : HTTP par options, heartbeat, --from-file complété par les options", async () => {
    const { server, env } = await setup()
    await runCli(["status", "monitors", "create", "--name", "Site", "--url", "https://exemple.ch", "--method", "HEAD", "--interval-seconds", "300", "--expected-status", "2xx", "--expected-status", "301", "--channel-id", "ch_1"], { env })
    assert.deepEqual(sent(server, "/api/v1/status/monitors"), { name: "Site", url: "https://exemple.ch", method: "HEAD", interval_seconds: 300, expected_status: ["2xx", "301"], channel_ids: ["ch_1"] })
    const file = `${env.XDG_CONFIG_HOME}/moniteur.json`
    await writeFile(file, JSON.stringify({ name: "Sauvegarde", heartbeat: { cron: "0 3 * * *" }, external_id: "outil:1" }))
    await runCli(["status", "monitors", "create", "--from-file", file, "--grace-seconds", "600"], { env })
    assert.deepEqual(sent(server, "/api/v1/status/monitors"), { name: "Sauvegarde", heartbeat: { cron: "0 3 * * *", grace_seconds: 600 }, external_id: "outil:1" })
    await writeFile(file, "[1]")
    assert.equal((await runCli(["status", "monitors", "create", "--from-file", file], { env })).code, 2, "pas un objet")
  })

  it("incidents : --affected et --notify vers affected et notify ; maintenances : starts_at, ends_at", async () => {
    const { server, env } = await setup()
    const create = ["status", "incidents", "create", "--page-id", "pg_1", "--title", "Panne", "--status", "identified", "--body", "Cause trouvée.", "--severity", "major", "--affected", "cmp_1=major_outage", "--notify", "--yes"]
    assert.equal((await runCli(create, { env })).code, 0)
    assert.deepEqual(sent(server, "/api/v1/status/incidents"), { page_id: "pg_1", title: "Panne", status: "identified", body: "Cause trouvée.", severity: "major", affected: [{ component_id: "cmp_1", status: "major_outage" }], notify: true })
    await runCli(["status", "incidents", "resolve", "inc_1", "--body", "Résolu."], { env })
    assert.deepEqual(sent(server, "/api/v1/status/incidents/inc_1/resolve"), { body: "Résolu." })
    await runCli(["status", "maintenances", "create", "--page-id", "pg_1", "--title", "M", "--body", "B", "--starts-at", "2026-12-01T22:00:00+01:00", "--ends-at", "2026-12-01T23:00:00+01:00", "--test"], { env })
    assert.deepEqual(sent(server, "/api/v1/status/maintenances"), { page_id: "pg_1", title: "M", body: "B", starts_at: "2026-12-01T22:00:00+01:00", ends_at: "2026-12-01T23:00:00+01:00", test: true })
  })

  it("mail send --batch : la liste du fichier dans { emails }, une clé d'idempotence, les identifiants un par ligne", async () => {
    const { server, env } = await setup()
    const file = `${env.XDG_CONFIG_HOME}/lot.json`
    const emails = [{ from: "a@exemple.ch", to: "b@exemple.ch", subject: "1", text: "x" }, { from: "a@exemple.ch", to: "c@exemple.ch", subject: "2", text: "y" }]
    await writeFile(file, JSON.stringify(emails))
    const out = await runCli(["mail", "send", "--batch", file], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "em_1\nem_2\n")
    assert.deepEqual(sent(server, "/api/v1/mail/emails/batch"), { emails })
    assert.ok(server.calls[0]?.idempotency)
    const mixed = await runCli(["mail", "send", "--batch", file, "--to", "x@exemple.ch", "--json"], { env })
    assert.equal(mixed.code, 2)
    assert.match(onlyJson(mixed.stdout).error.message, /--to/)
  })
})

describe("pagination, 404, 422", () => {
  it("une liste d'E-mails : --limit et --after passent, la page suivante est dite sur stderr", async () => {
    const { server, env } = await setup()
    const out = await runCli(["mail", "contacts", "list", "--limit", "1", "--after", "c1"], { env })
    assert.equal(out.code, 0)
    assert.equal(out.stderr, "Page suivante : --after c2\n")
    assert.equal(server.calls[0]?.query.get("limit"), "1")
    assert.equal(server.calls[0]?.query.get("after"), "c1")
    const status = await runCli(["status", "maintenances", "list", "--cursor", "c1", "--state", "closed"], { env })
    assert.equal(status.stderr, "Page suivante : --cursor c2\n")
    assert.equal(server.calls[1]?.query.get("cursor"), "c1")
    assert.equal(server.calls[1]?.query.get("state"), "closed")
  })

  it("identifiant inconnu : 4, pour une lecture comme pour une écriture", async () => {
    const { env } = await setup()
    for (const args of [["status", "monitors", "get", "mon_x"], ["mail", "contacts", "get", "ct_x"], ["status", "incidents", "resolve", "inc_x", "--body", "x"], ["mail", "webhooks", "remove", "wh_x", "--yes"]]) {
      const { code, stdout } = await runCli([...args, "--json"], { env })
      assert.equal(code, 4, args.join(" "))
      assert.equal(onlyJson(stdout).error.code, "http_404")
    }
  })

  it("corps refusé : 5, un message par champ sur stderr, le refus du corps entier sous « corps »", async () => {
    const { env } = await setup()
    const out = await runCli(["status", "monitors", "create", "--name", "Site"], { env })
    assert.equal(out.code, 5)
    assert.match(out.stderr, /Refus de l'API \(422, validation_failed\) : Corps de la requête refusé\.\n {2}- corps : Donner soit `url` \(HTTP\), soit `heartbeat`\.\n {2}- name : /)
    const machine = await runCli(["mail", "webhooks", "add", "--endpoint", "https://exemple.ch", "--event", "", "--json"], { env })
    assert.equal(machine.code, 2, "--event vide : usage")
  })
})

describe("confirmations : hors terminal, --yes obligatoire, rien d'envoyé sans lui", () => {
  it("remove et delete : 2, aucun DELETE", async () => {
    const { server, env } = await setup()
    for (const args of [["mail", "contacts", "remove", "ct_1"], ["mail", "webhooks", "remove", "wh_1"], ["status", "monitors", "delete", "mon_1"]]) {
      const { code, stdout } = await runCli([...args, "--json"], { env })
      assert.equal(code, 2, args.join(" "))
      assert.match(onlyJson(stdout).error.message, /Supprimer .* \? C'est sans retour\. Confirme avec --yes/)
    }
    assert.equal(server.calls.length, 0)
  })

  it("broadcasts send : la question montre l'objet et la liste lus avant ; sans --yes, rien ne part", async () => {
    const { server, env } = await setup()
    const { code, stderr } = await runCli(["mail", "broadcasts", "send", "bc_1", "--at", "2026-12-01T09:00:00+01:00"], { env })
    assert.equal(code, 2)
    assert.match(stderr, /Envoyer « Nouveautés » à la liste Clients \(120 contacts\) le 2026-12-01T09:00:00\+01:00 \?/)
    assert.ok(!server.calls.some((call) => call.method === "POST"))
    await runCli(["mail", "broadcasts", "send", "bc_1", "--at", "2026-12-01T09:00:00+01:00", "--yes"], { env })
    assert.deepEqual(sent(server, "/api/v1/mail/broadcasts/bc_1/send"), { scheduled_at: "2026-12-01T09:00:00+01:00" })
  })

  it("incidents avec --notify : 2 sans --yes ; sans --notify, pas de question", async () => {
    const { server, env } = await setup()
    const update = ["status", "incidents", "update", "inc_1", "--status", "monitoring", "--body", "Corrigé."]
    const refused = await runCli([...update, "--notify"], { env })
    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /Prévenir les abonnés de la page par e-mail \?/)
    assert.equal(server.calls.length, 0)
    assert.equal((await runCli(update, { env })).code, 0)
    assert.deepEqual(sent(server, "/api/v1/status/incidents/inc_1/updates"), { status: "monitoring", body: "Corrigé." })
  })
})

describe("secrets rendus une fois", () => {
  it("webhooks add : le secret sur stdout une fois, l'avertissement sur stderr, rien dans --debug", async () => {
    const { env } = await setup()
    const out = await runCli(["mail", "webhooks", "add", "--endpoint", "https://exemple.ch/hooks", "--event", "email.bounced", "--debug"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, `${SIGNING_SECRET}\n`)
    assert.match(out.stderr, /Webhook wh_1 créé\. Secret de signature ci-dessous : il ne sera plus montré/)
    assert.match(out.stderr, /\[debug\] POST \/api\/v1\/mail\/webhooks 200/)
    assert.ok(!out.stderr.includes(SIGNING_SECRET))
    const machine = await runCli(["mail", "webhooks", "add", "--endpoint", "https://exemple.ch/hooks", "--event", "email.bounced", "--json", "--debug"], { env })
    assert.equal(onlyJson(machine.stdout).signing_secret, SIGNING_SECRET)
    assert.ok(!machine.stderr.includes(SIGNING_SECRET))
  })

  it("monitors create d'un heartbeat : l'adresse de ping sur stdout une fois, jamais dans --debug", async () => {
    const { env } = await setup()
    const out = await runCli(["status", "monitors", "create", "--name", "Sauvegarde", "--period-seconds", "86400", "--debug"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, `${PING_URL}\n`)
    assert.match(out.stderr, /Moniteur mon_2\. Adresse de ping ci-dessous : elle ne sera plus montrée/)
    assert.ok(!out.stderr.includes(PING_URL))
    const machine = await runCli(["status", "monitors", "create", "--name", "Sauvegarde", "--period-seconds", "86400", "--json"], { env })
    assert.equal(onlyJson(machine.stdout).ping_url, PING_URL)
  })
})
