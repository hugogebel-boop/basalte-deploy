import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, beforeEach, describe, it } from "node:test"

import { cleanEnv, onlyJson, runCli } from "./helpers.js"

// Clés et valeurs réservées à l'équipe HGDC (`key-writes.js`, `env get` d'`env.js` ; routes `staff` du module `id` de
// basalte, ADR 0030) : le jeton personnel seul, l'organisation dans Basalte-Organization, la clé créée et la valeur
// lue sur stdout seulement, jamais dans un message ni dans `--debug`, la révocation confirmée.

const TOKEN = `hgdc_pat_${"k".repeat(38)}`
const CREATED = `hgdc_mail_${"s".repeat(40)}`
const VALUE = "valeur-tres-confidentielle"

/** @type {{ method: string, path: string, organization: string | undefined, body: unknown }[]} */
let seen = []
/** Réponse forcée du prochain appel d'écriture, sinon celle de la table. @type {{ status: number, body: unknown } | undefined} */
let forced
const server = createServer((request, response) => {
  let raw = ""
  request.on("data", (chunk) => (raw += chunk))
  request.on("end", () => {
    const organization = request.headers["basalte-organization"]
    const method = request.method ?? "GET"
    const path = request.url ?? ""
    seen.push({ method, path, organization: typeof organization === "string" ? organization : undefined, body: raw ? JSON.parse(raw) : undefined })
    /** @param {number} status @param {unknown} body */
    const answer = (status, body) => {
      response.writeHead(status, { "content-type": status < 400 ? "application/json" : "application/problem+json" })
      response.end(JSON.stringify(body))
    }
    if (request.headers.authorization !== `Bearer ${TOKEN}`) return answer(401, { title: "refus" })
    if (method === "GET" && path === "/api/v1/mail/domains") return answer(200, { data: [{ id: "dom_1", name: "kfisa.ch" }] })
    if (method === "GET" && path.endsWith("/env/vars"))
      return answer(200, {
        data: [
          { id: "env_1", key: "SITE_URL", targets: ["production"], type: "plain", comment: null },
          { id: "env_2", key: "SITE_URL", targets: ["preview"], type: "plain", comment: null },
          { id: "env_3", key: "API_KEY", targets: ["production"], type: "sensitive", comment: null },
        ],
      })
    if (forced && method !== "GET") {
      const { status, body } = forced
      forced = undefined
      return answer(status, body)
    }
    if (method === "POST" && path.endsWith("/keys")) return answer(200, { id: "key_1", key: CREATED })
    if (method === "DELETE") return answer(200, { id: path.split("/").at(-1), revoked: true })
    if (method === "POST" && path.endsWith("/reveal")) return answer(200, { key: "SITE_URL", value: VALUE })
    return answer(404, { title: "Introuvable", detail: path })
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
const writes = () => seen.filter((call) => call.method !== "GET")
const last = () => /** @type {(typeof seen)[number]} */ (writes().at(-1))

describe("clés : créer, équipe HGDC", () => {
  it("chaque module : le corps de la console, l'organisation dans l'en-tête, la clé sur stdout seulement", async () => {
    /** @type {[string[], string, unknown][]} */
    const cases = [
      [["keys", "create", "--name", "CI", "--read-org"], "/api/v1/host/keys", { name: "CI", expiresInDays: 90, org: true }],
      [
        ["keys", "create", "--name", "Dépôt", "--project", "site", "--scope", "deploy", "--scope", "env_read", "--expires", "never"],
        "/api/v1/host/keys",
        { name: "Dépôt", scopes: ["host:deploy", "host:env_read"], project: "site", expiresInDays: null },
      ],
      [["mail", "keys", "create", "--name", "Formulaire", "--access", "send", "--domain", "kfisa.ch"], "/api/v1/mail/keys", { name: "Formulaire", permission: "sending_access", domainId: "dom_1", expiresInDays: 90 }],
      [["mail", "keys", "create", "--name", "Lettre", "--access", "full", "--read-billing"], "/api/v1/mail/keys", { name: "Lettre", permission: "full_access", expiresInDays: 90, billing: true }],
      [["status", "keys", "create", "--name", "Sonde", "--access", "write", "--expires", "30"], "/api/v1/status/keys", { name: "Sonde", scope: "write", lifetimeDays: 30 }],
      [["analytics", "keys", "create", "--name", "Stats", "--access", "read"], "/api/v1/analytics/keys", { name: "Stats", access: "read", lifetimeDays: 90 }],
      [["docs", "keys", "create", "--name", "Docs", "--access", "sync", "--expires", "365"], "/api/v1/docs/keys", { name: "Docs", access: "sync", lifetimeDays: 365 }],
    ]
    for (const [args, path, body] of cases) {
      const result = await run([...args, "--org", "acme"])
      assert.equal(result.code, 0, `${args.join(" ")} : ${result.stderr}`)
      assert.deepEqual(last(), { method: "POST", path, organization: "acme", body }, args.join(" "))
      assert.equal(result.stdout, `${CREATED}\n`)
      assert.doesNotMatch(result.stderr, new RegExp(CREATED))
      assert.match(result.stderr, /ne s'affichera plus/)
    }
  })

  it("--json : la clé dans l'objet ; --debug : ni la clé ni le corps dans le journal", async () => {
    const json = await run(["analytics", "keys", "create", "--name", "Stats", "--access", "write", "--json"])
    assert.deepEqual(onlyJson(json.stdout), { ok: true, id: "key_1", key: CREATED })
    const debug = await run(["mail", "keys", "create", "--name", "Lettre", "--access", "full", "--debug"])
    assert.equal(debug.stdout, `${CREATED}\n`)
    assert.match(debug.stderr, /\[debug\] POST /)
    assert.doesNotMatch(debug.stderr, new RegExp(CREATED))
  })

  it("erreurs d'usage avant tout appel : nom, accès, durée, droit, domaine sans clé d'envoi", async () => {
    for (const args of [
      ["keys", "create"],
      ["mail", "keys", "create", "--name", "X"],
      ["status", "keys", "create", "--name", "X", "--access", "admin"],
      ["analytics", "keys", "create", "--name", "X", "--access", "read", "--expires", "7"],
      ["keys", "create", "--name", "X", "--scope", "admin"],
      ["mail", "keys", "create", "--name", "X", "--access", "full", "--domain", "kfisa.ch"],
    ]) {
      const result = await run(args)
      assert.equal(result.code, 2, args.join(" "))
    }
    assert.deepEqual(writes(), [])
  })

  it("un domaine d'envoi inconnu : introuvable, rien de créé", async () => {
    const result = await run(["mail", "keys", "create", "--name", "X", "--access", "send", "--domain", "autre.ch"])
    assert.equal(result.code, 4)
    assert.deepEqual(writes(), [])
  })

  it("le refus de l'équipe (403) dit ce qu'il faut ; une clé de module ne passe pas", async () => {
    forced = { status: 403, body: { title: "Interdit", detail: "Réservé à l'équipe HGDC, par son jeton personnel." } }
    const refused = await run(["status", "keys", "create", "--name", "X", "--access", "read"])
    assert.equal(refused.code, 3)
    assert.match(refused.stderr, /basalte login/)
    const env = await cleanEnv({ BASALTE_API: API, BASALTE_TOKEN: `hgdc_status_${"a".repeat(40)}` })
    const moduleKey = await runCli(["status", "keys", "create", "--name", "X", "--access", "read"], { env })
    assert.equal(moduleKey.code, 3)
    assert.match(moduleKey.stderr, /jeton personnel/)
  })
})

describe("clés : révoquer, équipe HGDC", () => {
  it("mail, status, analytics, docs : DELETE avec --yes ; sans terminal ni --yes, rien", async () => {
    for (const module of ["mail", "status", "analytics", "docs"]) {
      const refused = await run([module, "keys", "revoke", "key_9"])
      assert.notEqual(refused.code, 0, module)
      assert.deepEqual(writes(), [], module)
      const done = await run([module, "keys", "revoke", "key_9", "--yes", "--org", "acme"])
      assert.equal(done.code, 0, `${module} : ${done.stderr}`)
      assert.deepEqual(last(), { method: "DELETE", path: `/api/v1/${module}/keys/key_9`, organization: "acme", body: undefined })
      seen = []
    }
  })
})

describe("env get, équipe HGDC", () => {
  it("la valeur sur stdout seulement, la ligne de l'environnement choisi", async () => {
    const result = await run(["env", "get", "SITE_URL", "--project", "site", "--target", "preview", "--org", "acme"])
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.stdout, `${VALUE}\n`)
    assert.doesNotMatch(result.stderr, new RegExp(VALUE))
    assert.deepEqual(last(), { method: "POST", path: "/api/v1/host/projects/site/env/env_2/reveal", organization: "acme", body: undefined })
    const json = await run(["env", "get", "SITE_URL", "--project", "site", "--target", "production", "--json"])
    assert.deepEqual(onlyJson(json.stdout), { ok: true, key: "SITE_URL", targets: ["production"], value: VALUE })
    const debug = await run(["env", "get", "SITE_URL", "--project", "site", "--target", "production", "--debug"])
    assert.match(debug.stderr, /\[debug\] POST /)
    assert.doesNotMatch(debug.stderr, new RegExp(VALUE))
  })

  it("plusieurs lignes sans --target, une variable sensible, un nom inconnu : rien de lu", async () => {
    assert.equal((await run(["env", "get", "SITE_URL", "--project", "site"])).code, 2)
    const sensitive = await run(["env", "get", "API_KEY", "--project", "site"])
    assert.equal(sensitive.code, 2)
    assert.match(sensitive.stderr, /sensible/)
    assert.equal((await run(["env", "get", "INCONNU", "--project", "site"])).code, 4)
    assert.deepEqual(writes(), [])
  })

  it("le refus de l'équipe (403) dit ce qu'il faut", async () => {
    forced = { status: 403, body: { title: "Interdit", detail: "Réservé à l'équipe HGDC, par son jeton personnel." } }
    const refused = await run(["env", "get", "SITE_URL", "--project", "site", "--target", "production"])
    assert.equal(refused.code, 3)
    assert.match(refused.stderr, /basalte login/)
  })
})
