// La famille `projects` au-delà de la lecture, sur l'exécutable, contre la fausse API : création (slug sur stdout,
// conseil de `basalte link`), réglages (seulement les options données), suppression (règles de `confirm`), 403.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { api, cleanEnv, commandCases, KEY, onlyJson, runCli } from "./helpers.js"

commandCases([
  { args: ["projects", "create", "Mon site", "--framework", "astro"], path: "/api/v1/host/projects", text: /^mon-site\n$/, json: (/** @type {any} */ r) => assert.equal(r.slug, "mon-site"), usage: ["projects", "create", "Mon site"] },
  { args: ["projects", "update", "--project", "site", "--build-command", "npm run build:site"], path: "", text: /^$/, json: (/** @type {any} */ r) => assert.equal(r.buildCommand, "npm run build:site"), usage: ["projects", "update", "--project", "site"] },
  { args: ["projects", "delete", "--project", "site", "--confirm", "site", "--yes"], path: "", text: /^$/, json: (/** @type {any} */ r) => assert.deepEqual(r, { ok: true, id: "prj_1", deleted: true }), usage: ["projects", "delete", "--project", "site", "--yes"] },
])

/** Une fausse API et l'environnement qui y mène. @param {Parameters<typeof api>[0]} [options] */
async function setup(options) {
  const server = await api(options)
  return { server, env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api }) }
}

/** Le corps JSON du dernier appel `method`. @param {Awaited<ReturnType<typeof api>>} server @param {string} method */
const sent = (server, method) => JSON.parse(String(server.calls.filter((call) => call.method === method).at(-1)?.body))

describe("projects create et update", () => {
  it("create : Node 24.x par défaut, les réglages donnés aux noms de l'API, le conseil de `basalte link`", async () => {
    const { server, env } = await setup()
    const out = await runCli(["projects", "create", "Docs", "--framework", "hgdc-docs", "--root-directory", "docs", "--output-directory", "dist"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "docs\n")
    assert.match(out.stderr, /Projet docs créé\. Pour déployer depuis ce dossier : `basalte link --project docs`/)
    assert.deepEqual(sent(server, "POST"), { name: "Docs", nodeVersion: "24.x", framework: "hgdc-docs", rootDirectory: "docs", outputDirectory: "dist" })
    await runCli(["projects", "create", "Docs", "--framework", "vite", "--node-version", "22.x"], { env })
    assert.equal(sent(server, "POST").nodeVersion, "22.x")
  })

  it("update : seulement les options données ; un texte vide part tel quel (le défaut du framework)", async () => {
    const { server, env } = await setup()
    const out = await runCli(["projects", "update", "--project", "site", "--name", "Site vitrine", "--install-command", ""], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /site mis à jour\./)
    assert.deepEqual(sent(server, "PATCH"), { name: "Site vitrine", installCommand: "" })
  })

  it("403 : code 3, le remède dit de prendre une clé d'accès complet", async () => {
    const forbidden = { status: 403, json: { title: "Refusé", status: 403, detail: "Cette clé ne peut pas faire ce geste." } }
    const { env } = await setup({ override: (req) => (req.method !== "GET" ? forbidden : undefined) })
    for (const args of [["create", "X", "--framework", "astro"], ["update", "--project", "site", "--name", "Y"], ["delete", "--project", "site", "--confirm", "site", "--yes"]]) {
      const out = await runCli(["projects", ...args, "--json"], { env })
      assert.equal(out.code, 3, args.join(" "))
      assert.match(onlyJson(out.stdout).error.remedy, /Accès complet/)
    }
  })
})

describe("projects delete : confirmation", () => {
  it("hors terminal : --yes et --confirm ensemble, sinon 2 sans appel", async () => {
    const { server, env } = await setup()
    for (const extra of [[], ["--yes"], ["--confirm", "site"]]) {
      const out = await runCli(["projects", "delete", "--project", "site", ...extra, "--json"], { env })
      assert.equal(out.code, 2, extra.join(" "))
      assert.match(onlyJson(out.stdout).error.message, /--yes et --confirm/)
    }
    assert.equal(server.calls.length, 0)
  })

  it("le slug part dans `confirm` ; un slug faux est refusé par l'API (5), rien de supprimé", async () => {
    const { server, env } = await setup()
    const wrong = await runCli(["projects", "delete", "--project", "site", "--confirm", "autre", "--yes"], { env })
    assert.equal(wrong.code, 5)
    assert.match(wrong.stderr, /confirm : Recopie le slug du projet\./)
    assert.equal(server.calls.at(-1)?.query.get("confirm"), "autre")
  })

  it("projet inconnu : 4", async () => {
    const { env } = await setup({ override: (req) => (req.project === "nope" ? { status: 404, json: { title: "Introuvable", status: 404 } } : undefined) })
    assert.equal((await runCli(["projects", "update", "--project", "nope", "--name", "x"], { env })).code, 4)
  })
})
