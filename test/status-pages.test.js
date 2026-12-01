// Pages de statut et composants (0.11.0), sur l'exécutable, contre la fausse API : texte et --json, corps envoyés,
// confirmation qui nomme la page, 403 d'une clé « Lecture », 404, 422 champ par champ.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { assertWriteKeyRemedy, bodies, commandCases, onlyJson, runCli, statusSetup } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

const PAGE = "/api/v1/status/pages/pg_1"
const COMPONENTS = `${PAGE}/components`

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  {
    args: ["status", "pages", "get", "pg_1"],
    path: PAGE,
    text: /^Identifiant +: pg_1\nNom +: Statut\nAdresse +: https:\/\/status\.hgdc\.ch\/exemple\n[\s\S]*État +: publiée\nDomaine +: status\.exemple\.ch \(pending\)\n[\s\S]*Historique +: list, 90 jours\n[\s\S]*Modèles +: resolved\n/,
    json: json({ id: "pg_1", component_count: 2 }),
    usage: ["status", "pages", "get"],
  },
  { args: ["status", "pages", "create", "--name", "Atelier", "--slug", "atelier"], path: "/api/v1/status/pages", text: /^pg_2\n$/, json: json({ id: "pg_2" }), usage: ["status", "pages", "create", "--name", "Atelier"] },
  { args: ["status", "pages", "update", "pg_1", "--theme", "dark"], path: PAGE, text: /^$/, json: json({ message: "Page « Statut » modifiée." }), usage: ["status", "pages", "update", "pg_1"] },
  { args: ["status", "pages", "publish", "pg_1"], path: `${PAGE}/publish`, text: /^$/, json: json({ message: "Page « Statut » publiée." }), usage: ["status", "pages", "publish"] },
  { args: ["status", "pages", "unpublish", "pg_1", "--yes"], path: [PAGE, `${PAGE}/unpublish`], text: /^$/, json: json({ id: "pg_1" }), usage: ["status", "pages", "unpublish", "--yes"] },
  { args: ["status", "pages", "delete", "pg_1", "--yes"], path: PAGE, text: /^$/, json: json({ id: "pg_1" }), usage: ["status", "pages", "delete", "pg_1", "pg_2"] },
  { args: ["status", "components", "list", "pg_1"], path: COMPONENTS, text: /^cmp_1 +visible +Services +Site +1 moniteur\ncmp_2 +masqué +Ancien +0 moniteur\n$/, json: json({ data: [{ id: "cmp_1", name: "Site", description: null, group: "Services", position: 0, hidden: false, monitor_ids: ["mon_1"] }, { id: "cmp_2", name: "Ancien", description: null, group: null, position: 1, hidden: true, monitor_ids: [] }] }), usage: ["status", "components", "list"] },
  { args: ["status", "components", "add", "pg_1", "--name", "Paiement"], path: COMPONENTS, text: /^cmp_3\n$/, json: json({ id: "cmp_3" }), usage: ["status", "components", "add", "pg_1"] },
  { args: ["status", "components", "update", "pg_1", "cmp_1", "--hidden"], path: `${COMPONENTS}/cmp_1`, text: /^$/, json: json({ id: "cmp_1" }), usage: ["status", "components", "update", "pg_1", "cmp_1", "--move", "haut"] },
  { args: ["status", "components", "remove", "pg_1", "cmp_1", "--yes"], path: `${COMPONENTS}/cmp_1`, text: /^$/, json: json({ id: "cmp_1" }), usage: ["status", "components", "remove", "pg_1", "--yes"] },
]

commandCases(CASES)

describe("status pages : corps envoyés", () => {
  it("update : options aux noms de l'API, texte vide en null, modèles en liste, abonnements à deux sens", async () => {
    const { server, env } = await statusSetup()
    const args = ["status", "pages", "update", "pg_1", "--accent-color", "#112233", "--support-url", "", "--no-subscriptions", "--incident-history-days", "30", "--template", "resolved=Tout va bien."]
    const out = await runCli(args, { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /Page « Statut » modifiée\./)
    assert.deepEqual(bodies(server, "PATCH", PAGE), [
      { accent_color: "#112233", support_url: null, subscriptions_enabled: false, incident_history_days: 30, message_templates: [{ status: "resolved", body: "Tout va bien." }] },
    ])
    assert.equal((await runCli(["status", "pages", "update", "pg_1", "--subscriptions", "--no-subscriptions"], { env })).code, 2)
  })

  it("create : identifiant sur stdout, message sur stderr ; adresse prise : 5 avec le motif", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "pages", "create", "--name", "Atelier", "--slug", "atelier", "--core-project-id", "prj_1"], { env })
    assert.equal(out.stdout, "pg_2\n")
    assert.match(out.stderr, /pas encore publiée/)
    assert.deepEqual(bodies(server, "POST", "/api/v1/status/pages"), [{ name: "Atelier", slug: "atelier", core_project_id: "prj_1" }])
    const taken = await runCli(["status", "pages", "create", "--name", "Bis", "--slug", "prise", "--json"], { env })
    assert.equal(taken.code, 5)
    assert.match(onlyJson(taken.stdout).error.message, /Cette adresse est déjà prise/)
  })

  it("422 champ par champ sur stderr", async () => {
    const { env } = await statusSetup()
    const out = await runCli(["status", "pages", "update", "pg_1", "--accent-color", "rouge"], { env })
    assert.equal(out.code, 5)
    assert.match(out.stderr, /- accent_color : Couleur attendue au format #rrggbb\./)
  })

  it("components update : masque, remplace les moniteurs, efface la section", async () => {
    const { server, env } = await statusSetup()
    const out = await runCli(["status", "components", "update", "pg_1", "cmp_1", "--hidden", "--monitor-id", "mon_1", "--monitor-id", "mon_2", "--group", "", "--move", "down"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(bodies(server, "PATCH", `${COMPONENTS}/cmp_1`), [{ group: null, monitor_ids: ["mon_1", "mon_2"], hidden: true, move: "down" }])
  })
})

describe("status pages : confirmation, clé, introuvable", () => {
  it("unpublish et delete sans --yes hors terminal : 2, la question nomme la page et son adresse, rien n'est écrit", async () => {
    const { server, env } = await statusSetup()
    for (const verb of ["unpublish", "delete"]) {
      const out = await runCli(["status", "pages", verb, "pg_1", "--json"], { env })
      assert.equal(out.code, 2, verb)
      assert.match(onlyJson(out.stdout).error.message, /la page « Statut » .*https:\/\/status\.hgdc\.ch\/exemple ne répondra plus/, verb)
    }
    assert.ok(server.calls.every((call) => call.method === "GET"))
    const component = await runCli(["status", "components", "remove", "pg_1", "cmp_1"], { env })
    assert.equal(component.code, 2)
    assert.match(component.stderr, /Retirer le composant cmp_1 de la page pg_1 \?/)
  })

  it("clé « Lecture » : 3, le remède demande une clé « Écriture »", async () => {
    await assertWriteKeyRemedy([
      ["pages", "create", "--name", "A", "--slug", "a"],
      ["pages", "update", "pg_1", "--theme", "dark"],
      ["pages", "publish", "pg_1"],
      ["components", "add", "pg_1", "--name", "API"],
      ["components", "remove", "pg_1", "cmp_1", "--yes"],
      ["monitors", "pause", "mon_1"],
    ])
  })

  it("page inconnue : 4", async () => {
    const { env } = await statusSetup()
    for (const args of [["pages", "get", "pg_9"], ["pages", "delete", "pg_9", "--yes"], ["components", "list", "pg_9"]])
      assert.equal((await runCli(["status", ...args], { env })).code, 4, args.join(" "))
  })
})
