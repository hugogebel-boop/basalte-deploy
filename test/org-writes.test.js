import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, beforeEach, describe, it } from "node:test"

import { cleanEnv, onlyJson, runCli } from "./helpers.js"

// Écritures de l'organisation, réservées à l'équipe HGDC (`org-writes.js`, routes `staff` du module `id` de basalte,
// ADR 0030) : le jeton personnel seul, l'organisation dans Basalte-Organization, une personne par son adresse, la
// confirmation de ce qui ne se rattrape pas (retirer, transférer, supprimer).

const TOKEN = `hgdc_pat_${"o".repeat(38)}`
const BASE = "/api/v1/org"

/** @type {{ method: string, path: string, organization: string | undefined, body: unknown }[]} */
let seen = []
/** Réponse forcée du prochain appel, sinon celle de la table. @type {{ status: number, body: unknown } | undefined} */
let forced
const server = createServer((request, response) => {
  let raw = ""
  request.on("data", (chunk) => (raw += chunk))
  request.on("end", () => {
    const organization = request.headers["basalte-organization"]
    const method = request.method ?? "GET"
    const path = request.url ?? ""
    seen.push({ method, path, organization: typeof organization === "string" ? organization : undefined, body: raw ? JSON.parse(raw) : undefined })
    /** @param {number} status @param {unknown} [body] */
    const answer = (status, body) => {
      if (body === undefined) {
        response.writeHead(status)
        return response.end()
      }
      response.writeHead(status, { "content-type": status < 400 ? "application/json" : "application/problem+json" })
      response.end(JSON.stringify(body))
    }
    if (request.headers.authorization !== `Bearer ${TOKEN}`) return answer(401, { title: "refus" })
    if (forced) {
      const { status, body } = forced
      forced = undefined
      return answer(status, body)
    }
    if (method === "GET" && path === BASE) return answer(200, { id: "org_1", name: "KFI SA", slug: "kfisa" })
    if (method === "POST" && path === `${BASE}/projects`) return answer(200, { id: "prj_1" })
    if (method === "POST" && path === `${BASE}/organizations`) return answer(200, { id: "org_2", slug: "jl-immobilier", name: "JL Immobilier" })
    if (method === "POST" && path === `${BASE}/allowlist`) return answer(200, { result: "added" })
    if (method === "POST" && path === `${BASE}/allowlist/remove`) return answer(200, { result: "absent" })
    return answer(204)
  })
})
await new Promise((ready) => server.listen(0, "127.0.0.1", () => ready(null)))
const address = server.address()
const API = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`
after(() => server.close())
beforeEach(() => {
  seen = []
  forced = undefined
})

/** Un poste connecté par le jeton personnel d'un compte de l'équipe, organisation par défaut `kfisa`. */
async function staffEnv() {
  const env = await cleanEnv({ BASALTE_API: API })
  const dir = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "auth.json"), JSON.stringify({ token: TOKEN, organization: "kfisa" }))
  return env
}

/** @param {string[]} args */
const run = async (args) => await runCli(args, { env: await staffEnv() })
const last = () => /** @type {(typeof seen)[number]} */ (seen.at(-1))

describe("org : écritures de l'équipe HGDC", () => {
  it("members : inviter, annuler, changer le rôle, la personne par son adresse, l'organisation dans l'en-tête", async () => {
    /** @type {[string[], string, unknown][]} */
    const cases = [
      [["org", "members", "invite", "ada@exemple.ch", "--org", "acme"], "/invitations", { email: "ada@exemple.ch", role: "member" }],
      [["org", "members", "invite", "ada@exemple.ch", "--role", "admin", "--org", "acme"], "/invitations", { email: "ada@exemple.ch", role: "admin" }],
      [["org", "members", "cancel-invite", "ada@exemple.ch", "--org", "acme"], "/invitations/cancel", { email: "ada@exemple.ch" }],
      [["org", "members", "role", "ada@exemple.ch", "--role", "owner", "--org", "acme"], "/members/role", { email: "ada@exemple.ch", role: "owner" }],
    ]
    for (const [args, path, body] of cases) {
      const out = await run(args)
      assert.equal(out.code, 0, `${args.join(" ")} : ${out.stderr}`)
      assert.deepEqual(last(), { method: "POST", path: `${BASE}${path}`, organization: "acme", body }, args.join(" "))
    }
  })

  it("members : un rôle inconnu, une invitation en propriétaire, un rôle manquant : erreur d'usage, rien d'envoyé", async () => {
    for (const args of [
      ["org", "members", "invite", "ada@exemple.ch", "--role", "owner"],
      ["org", "members", "role", "ada@exemple.ch", "--role", "chef"],
      ["org", "members", "role", "ada@exemple.ch"],
      ["org", "members", "invite"],
    ])
      assert.equal((await run(args)).code, 2, args.join(" "))
    assert.equal(seen.length, 0)
  })

  it("members remove et transfer demandent --yes ; avec, la bonne adresse et une phrase", async () => {
    for (const verb of ["remove", "transfer"]) {
      const refused = await run(["org", "members", verb, "ada@exemple.ch"])
      assert.equal(refused.code, 2, verb)
      assert.match(refused.stderr, /--yes/)
    }
    assert.equal(seen.length, 0)
    for (const verb of ["remove", "transfer"]) {
      const out = await run(["org", "members", verb, "ada@exemple.ch", "--yes", "--json"])
      assert.equal(out.code, 0, out.stderr)
      assert.deepEqual(onlyJson(out.stdout), { ok: true, email: "ada@exemple.ch", done: true })
      assert.deepEqual(last(), { method: "POST", path: `${BASE}/members/${verb}`, organization: "kfisa", body: { email: "ada@exemple.ch" } })
    }
  })

  it("create : le nom en argument, l'IDE s'il est donné, l'appel part de --org ; rend l'adresse", async () => {
    const out = await run(["org", "create", "JL Immobilier", "--org", "hgdc"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(last(), { method: "POST", path: `${BASE}/organizations`, organization: "hgdc", body: { name: "JL Immobilier" } })
    assert.match(out.stdout, /jl-immobilier/)
    const json = await run(["org", "create", "JL Immobilier", "--ide", "CHE-123.456.789", "--json"])
    assert.equal(json.code, 0, json.stderr)
    assert.deepEqual(last().body, { name: "JL Immobilier", ide: "CHE-123.456.789" })
    assert.deepEqual(onlyJson(json.stdout), { ok: true, id: "org_2", slug: "jl-immobilier", name: "JL Immobilier" })
    seen = []
    assert.equal((await run(["org", "create"])).code, 2)
    assert.equal(seen.length, 0)
  })

  it("update : sans --name, garde le nom actuel ; sans rien, erreur d'usage", async () => {
    const out = await run(["org", "update", "--ide", "CHE-123.456.789"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(
      seen.map((call) => [call.method, call.path, call.body]),
      [
        ["GET", BASE, undefined],
        ["PATCH", BASE, { name: "KFI SA", ide: "CHE-123.456.789" }],
      ],
    )
    seen = []
    assert.equal((await run(["org", "update", "--name", "Acme SA"])).code, 0)
    assert.deepEqual(seen.map((call) => [call.method, call.body]), [["PATCH", { name: "Acme SA" }]])
    assert.equal((await run(["org", "update"])).code, 2)
  })

  it("projects : créer rend l'identifiant, modifier envoie ce qui est donné, supprimer demande --yes", async () => {
    const created = await run(["org", "projects", "create", "--name", "Site", "--kind", "hosted"])
    assert.equal(created.code, 0, created.stderr)
    assert.equal(created.stdout, "prj_1\n")
    assert.deepEqual(last().body, { name: "Site", kind: "hosted" })
    assert.equal((await run(["org", "projects", "create", "--name", "Site", "--kind", "autre"])).code, 2)
    const updated = await run(["org", "projects", "update", "prj_1", "--module", "host", "--module", "status"])
    assert.equal(updated.code, 0, updated.stderr)
    assert.deepEqual([last().method, last().path, last().body], ["PATCH", `${BASE}/projects/prj_1`, { modules: ["host", "status"] }])
    assert.equal((await run(["org", "projects", "update", "prj_1"])).code, 2, "rien à changer")
    assert.equal((await run(["org", "projects", "delete", "prj_1"])).code, 2, "sans --yes")
    const deleted = await run(["org", "projects", "delete", "prj_1", "--yes"])
    assert.equal(deleted.code, 0, deleted.stderr)
    assert.deepEqual([last().method, last().path], ["DELETE", `${BASE}/projects/prj_1`])
  })

  it("branding : les deux réglages demandés ; l'icône se retire avec --yes", async () => {
    assert.equal((await run(["org", "branding", "set", "--color", "#0055aa"])).code, 2)
    const out = await run(["org", "branding", "set", "--display-name", "KFI", "--color", ""])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([last().method, last().path, last().body], ["PUT", `${BASE}/branding`, { displayName: "KFI", color: "" }])
    assert.equal((await run(["org", "branding", "remove-logo"])).code, 2)
    assert.equal((await run(["org", "branding", "remove-logo", "--yes"])).code, 0)
    assert.deepEqual([last().method, last().path], ["DELETE", `${BASE}/branding/logo`])
  })

  it("allowlist : ouvrir et fermer une adresse, le résultat en phrase ou en JSON", async () => {
    const added = await run(["org", "allowlist", "add", "ada@exemple.ch"])
    assert.equal(added.code, 0, added.stderr)
    assert.match(added.stderr, /ada@exemple\.ch peut s'inscrire\./)
    assert.deepEqual(last().body, { email: "ada@exemple.ch" })
    const removed = await run(["org", "allowlist", "remove", "ada@exemple.ch", "--json"])
    assert.deepEqual(onlyJson(removed.stdout), { ok: true, email: "ada@exemple.ch", result: "absent" })
    assert.equal(last().path, `${BASE}/allowlist/remove`)
  })

  it("le refus de l'équipe (403) dit quoi faire ; un refus de rôle et un 404 gardent leur message", async () => {
    forced = { status: 403, body: { title: "Interdit", detail: "Réservé à l'équipe HGDC, par son jeton personnel." } }
    const refused = await run(["org", "members", "role", "olga@exemple.ch", "--role", "member"])
    assert.notEqual(refused.code, 0)
    assert.match(refused.stderr, /Réservé à l'équipe HGDC : connecte-toi avec `basalte login`/)
    forced = { status: 403, body: { title: "Interdit", detail: "Ton rôle ne permet pas cette action." } }
    const role = await run(["org", "members", "role", "olga@exemple.ch", "--role", "member"])
    assert.match(role.stderr, /Ton rôle ne permet pas cette action./)
    assert.doesNotMatch(role.stderr, /connecte-toi avec/)
    forced = { status: 404, body: { title: "Introuvable", detail: "Cette personne ne fait pas partie de l'organisation." } }
    const missing = await run(["org", "members", "remove", "gus@exemple.ch", "--yes"])
    assert.equal(missing.code, 4)
    assert.match(missing.stderr, /ne fait pas partie de l'organisation/)
  })

  it("une clé de module seule : aucune écriture, rien d'envoyé (code 3)", async () => {
    const env = await cleanEnv({ BASALTE_API: API, BASALTE_TOKEN: `hgdc_host_${"c".repeat(38)}` })
    const out = await runCli(["org", "members", "invite", "ada@exemple.ch"], { env })
    assert.equal(out.code, 3)
    assert.match(out.stderr, /Aucun jeton personnel[\s\S]*Réservé à l'équipe HGDC/)
    assert.equal(seen.length, 0)
  })
})
