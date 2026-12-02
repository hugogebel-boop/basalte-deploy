import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, beforeEach, describe, it } from "node:test"

import { cleanEnv, onlyJson, runCli } from "./helpers.js"

// Derniers gestes de la console par l'API par clé (`projects-git.js`, `mail-studio.js`, `status-tools.js`) : le corps
// envoyé, aux noms de l'API ; l'organisation du jeton personnel dans Basalte-Organization ; les erreurs d'usage avant
// tout appel ; une confirmation pour ce qui ne se rattrape pas ; la console de l'équipe d'E-mails par le jeton
// personnel seulement.

const TOKEN = `hgdc_pat_${"g".repeat(38)}`

/** @type {{ method: string, path: string, organization: string | undefined, body: unknown }[]} */
let seen = []
/** @type {{ status: number, body: unknown } | undefined} */
let forced

/** La réponse de la fausse API, par adresse. @param {string} method @param {string} path */
function answerOf(method, path) {
  if (path === "/api/v1/host/github/repos")
    return { data: [{ fullName: "acme/site", private: true, defaultBranch: "main", pushedAt: null, installationId: 7, projectSlug: null }] }
  if (path === "/api/v1/host/github/detect")
    return { framework: "astro", nodeVersion: "24.x", rootDirectory: "", defaultBranch: "main", apps: [] }
  if (path === "/api/v1/host/github/import") return { projectSlug: "site", pullRequest: "https://github.com/acme/site/pull/1", error: null }
  if (path.endsWith("/git/workflow")) return { pullRequest: "https://github.com/acme/site/pull/2" }
  if (path.endsWith("/git/disconnect") || path.endsWith("/git/detach")) return { id: "prj_1", detached: true }
  if (path.endsWith("/retention")) return { canceled: 30, errored: 90, preview: 30, production: null }
  if (path === "/api/v1/mail/brand")
    return { object: "brand", name: "Acme", website: null, description: null, logo: null, colors: { primary: "#c00000", background: "#ffffff", text: "#111111", accent: null }, font: "system", voice: null, address: null, configured: true }
  if (path === "/api/v1/mail/assets")
    return { object: "list", has_more: false, data: [{ object: "asset", id: "as_1", name: "logo.png", url: "https://x/logo.png", content_type: "image/png", size: 2048, created_at: "2026-12-01T10:00:00.000Z" }] }
  if (path.startsWith("/api/v1/mail/templates")) return method === "DELETE" ? { object: "template", id: "tp_1", deleted: true } : { object: "template", id: "tp_1" }
  if (path.startsWith("/api/v1/mail/assets/")) return { object: "asset", id: "as_1", deleted: true }
  if (path.endsWith("/project") && path.startsWith("/api/v1/mail")) return { object: "domain", id: "dom_1", name: "acme.ch", project_id: null }
  if (path.startsWith("/api/v1/mail/account") || path.startsWith("/api/v1/mail/admin"))
    return { object: "account", quota: { daily_limit: 5000 }, quota_request: { status: "approved" } }
  if (path.startsWith("/api/v1/mail/contacts/")) return { object: "contact", id: "ct_1" }
  if (path.endsWith("/inbound/in_1/test")) return { status: 202, text: "Reçu" }
  return { id: "x_1", message: "Fait." }
}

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
    if (forced) {
      const { status, body } = forced
      forced = undefined
      return answer(status, body)
    }
    return answer(200, answerOf(method, path))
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

/** Un poste connecté par un jeton personnel, organisation par défaut `kfisa`. */
async function personalEnv() {
  const env = await cleanEnv({ BASALTE_API: API })
  const dir = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "auth.json"), JSON.stringify({ token: TOKEN, organization: "kfisa" }))
  return env
}

/** @param {string[]} args */
const run = async (args) => await runCli(args, { env: await personalEnv() })
const last = () => /** @type {(typeof seen)[number]} */ (seen.at(-1))

/** @type {[string[], string, string, unknown][]} */
const CASES = [
  // Déploiements.
  [["projects", "git", "repos"], "GET", "/api/v1/host/github/repos", undefined],
  [["projects", "git", "detect", "--installation", "7", "--repo", "acme/site"], "POST", "/api/v1/host/github/detect", { installationId: 7, repo: "acme/site" }],
  [
    ["projects", "git", "import", "--installation", "7", "--repo", "acme/site", "--name", "Site", "--branch", "main", "--framework", "astro", "--root-directory", "web"],
    "POST",
    "/api/v1/host/github/import",
    { installationId: 7, repo: "acme/site", name: "Site", productionBranch: "main", framework: "astro", nodeVersion: "24.x", rootDirectory: "web" },
  ],
  [["projects", "git", "workflow", "--project", "site"], "POST", "/api/v1/host/projects/site/git/workflow", undefined],
  [["projects", "git", "disconnect", "--project", "site", "--yes"], "POST", "/api/v1/host/projects/site/git/disconnect", undefined],
  [["projects", "git", "detach", "--project", "docs", "--yes"], "POST", "/api/v1/host/projects/docs/git/detach", undefined],
  [["projects", "retention", "get", "--project", "site"], "GET", "/api/v1/host/projects/site/retention", undefined],
  [["projects", "retention", "set", "--project", "site", "--preview", "30", "--production", "never"], "PATCH", "/api/v1/host/projects/site/retention", { preview: 30, production: null }],
  // E-mails.
  [
    ["mail", "templates", "create", "--name", "Bienvenue", "--subject", "Bonjour", "--preview-text", "Nouveau", "--html", "<p>Bonjour</p>"],
    "POST",
    "/api/v1/mail/templates",
    { name: "Bienvenue", subject: "Bonjour", preview_text: "Nouveau", html: "<p>Bonjour</p>" },
  ],
  [["mail", "templates", "create", "--from-template", "tp_0"], "POST", "/api/v1/mail/templates", { from_template_id: "tp_0" }],
  [["mail", "templates", "update", "tp_1", "--reply-to", "info@acme.ch"], "PATCH", "/api/v1/mail/templates/tp_1", { reply_to: "info@acme.ch" }],
  [["mail", "templates", "remove", "tp_1", "--yes"], "DELETE", "/api/v1/mail/templates/tp_1", undefined],
  [["mail", "brands", "get"], "GET", "/api/v1/mail/brand", undefined],
  [
    ["mail", "brands", "set", "--name", "Atelier", "--website", "", "--primary", "#c00000", "--background", "#ffffff", "--text", "#111111", "--logo", "as_1"],
    "PUT",
    "/api/v1/mail/brand",
    { name: "Atelier", website: null, colors: { primary: "#c00000", background: "#ffffff", text: "#111111" }, logo_asset_id: "as_1" },
  ],
  [["mail", "brands", "set", "--no-logo"], "PUT", "/api/v1/mail/brand", { logo_asset_id: null }],
  [["mail", "assets", "list"], "GET", "/api/v1/mail/assets", undefined],
  [["mail", "assets", "remove", "as_1", "--yes"], "DELETE", "/api/v1/mail/assets/as_1", undefined],
  [["mail", "contacts", "status", "anne@exemple.ch", "unsubscribed"], "PATCH", "/api/v1/mail/contacts/anne%40exemple.ch", { unsubscribed: true }],
  [["mail", "contacts", "status", "ct_1", "subscribed"], "PATCH", "/api/v1/mail/contacts/ct_1", { unsubscribed: false }],
  [["mail", "domains", "project", "acme.ch", "--project", "prj_1"], "PUT", "/api/v1/mail/domains/acme.ch/project", { project_id: "prj_1" }],
  [["mail", "domains", "project", "acme.ch", "--none"], "PUT", "/api/v1/mail/domains/acme.ch/project", { project_id: null }],
  [["mail", "settings", "retention", "--body-days", "30", "--response-days", "never"], "PUT", "/api/v1/mail/account/retention", { body_days: 30, response_days: null }],
  [["mail", "settings", "quota-request", "--requested", "5000", "--reason", "Lettre mensuelle à nos clients."], "POST", "/api/v1/mail/account/quota-request", { requested: 5000, reason: "Lettre mensuelle à nos clients." }],
  [["mail", "admin", "suspend", "--reason", "Plaintes", "--yes"], "POST", "/api/v1/mail/admin/suspend", { reason: "Plaintes" }],
  [["mail", "admin", "resume"], "POST", "/api/v1/mail/admin/resume", undefined],
  [["mail", "admin", "resume-stream", "marketing"], "POST", "/api/v1/mail/admin/streams/marketing/resume", undefined],
  [["mail", "admin", "approve"], "POST", "/api/v1/mail/admin/approve", undefined],
  [["mail", "admin", "decide-quota", "--granted", "4000"], "POST", "/api/v1/mail/admin/quota-request/decide", { granted: 4000 }],
  [["mail", "admin", "decide-quota", "--refuse", "--note", "Trop tôt."], "POST", "/api/v1/mail/admin/quota-request/decide", { note: "Trop tôt." }],
  // Surveillance.
  [["status", "channels", "reminder", "ch_1", "--hours", "6"], "PUT", "/api/v1/status/channels/ch_1/reminder", { hours: 6 }],
  [["status", "channels", "resend", "ch_1"], "POST", "/api/v1/status/channels/ch_1/verification", undefined],
  [["status", "inbound", "test", "in_1", "--hook-url", "https://actions.status.hgdc.ch/hooks/abc"], "POST", "/api/v1/status/inbound/in_1/test", { hook_url: "https://actions.status.hgdc.ch/hooks/abc" }],
  [["status", "monitors", "project", "mo_1", "--project", "prj_1"], "PUT", "/api/v1/status/monitors/mo_1/project", { core_project_id: "prj_1" }],
  [["status", "monitors", "project", "mo_1", "--none"], "PUT", "/api/v1/status/monitors/mo_1/project", { core_project_id: null }],
  [["status", "pages", "test-email", "pg_1", "--kind", "incident", "--status", "resolved"], "POST", "/api/v1/status/pages/pg_1/test-email", { kind: "incident", status: "resolved" }],
]

describe("gestes de la console", () => {
  it("chaque commande : sa route, le corps aux noms de l'API, l'organisation dans l'en-tête", async () => {
    for (const [args, method, path, body] of CASES) {
      seen = []
      const result = await run([...args, "--org", "acme"])
      assert.equal(result.code, 0, `${args.join(" ")} : ${result.stderr}`)
      assert.deepEqual(last(), { method, path, organization: "acme", body }, args.join(" "))
    }
  })

  it("--json : la réponse de l'API ; un essai d'alerte écrit le statut rendu", async () => {
    const json = await run(["projects", "retention", "get", "--project", "site", "--json"])
    assert.deepEqual(onlyJson(json.stdout), { ok: true, canceled: 30, errored: 90, preview: 30, production: null })
    const tested = await run(["status", "inbound", "test", "in_1", "--hook-url", "https://x/hooks/abc"])
    assert.equal(tested.stdout, "HTTP 202 : Reçu\n")
    const imported = await run(["projects", "git", "import", "--installation", "7", "--repo", "acme/site", "--name", "Site", "--branch", "main", "--framework", "astro"])
    assert.equal(imported.stdout, "https://github.com/acme/site/pull/1\n")
  })

  it("erreurs d'usage avant tout appel", async () => {
    for (const args of [
      ["projects", "git", "detect", "--repo", "acme/site"],
      ["projects", "git", "import", "--installation", "7", "--repo", "acme/site", "--name", "Site"],
      ["projects", "retention", "set", "--project", "site"],
      ["projects", "retention", "set", "--project", "site", "--preview", "0"],
      ["mail", "templates", "update", "tp_1"],
      ["mail", "brands", "set", "--primary", "#c00000"],
      ["mail", "brands", "set", "--logo", "as_1", "--no-logo"],
      ["mail", "contacts", "status", "ct_1", "bounced"],
      ["mail", "domains", "project", "acme.ch"],
      ["mail", "settings", "retention", "--body-days", "30"],
      ["mail", "admin", "suspend", "--yes"],
      ["mail", "admin", "resume-stream", "courrier"],
      ["mail", "admin", "decide-quota", "--refuse"],
      ["mail", "admin", "decide-quota", "--granted", "4000", "--refuse", "--note", "Non"],
      ["status", "channels", "reminder", "ch_1", "--hours", "5"],
      ["status", "inbound", "test", "in_1"],
      ["status", "monitors", "project", "mo_1", "--project", "prj_1", "--none"],
      ["status", "pages", "test-email", "pg_1", "--kind", "panne", "--status", "resolved"],
    ]) {
      const result = await run(args)
      assert.equal(result.code, 2, `${args.join(" ")} : ${result.stderr}`)
    }
    assert.deepEqual(seen, [])
  })

  it("ce qui ne se rattrape pas se confirme : sans terminal ni --yes, rien n'est envoyé", async () => {
    for (const args of [
      ["projects", "git", "disconnect", "--project", "site"],
      ["projects", "git", "detach", "--project", "docs"],
      ["mail", "templates", "remove", "tp_1"],
      ["mail", "assets", "remove", "as_1"],
      ["mail", "admin", "suspend", "--reason", "Plaintes"],
    ]) {
      const result = await run(args)
      assert.notEqual(result.code, 0, args.join(" "))
    }
    assert.deepEqual(seen, [])
  })

  it("la console de l'équipe d'E-mails : une clé de module ne passe pas, le refus de l'équipe dit quoi faire", async () => {
    const env = await cleanEnv({ BASALTE_API: API, BASALTE_TOKEN: `hgdc_mail_${"a".repeat(40)}` })
    const moduleKey = await runCli(["mail", "admin", "approve"], { env })
    assert.equal(moduleKey.code, 3)
    assert.match(moduleKey.stderr, /jeton personnel/)
    assert.deepEqual(seen, [])
    forced = { status: 403, body: { title: "Interdit", detail: "Réservé à l'équipe HGDC, par son jeton personnel." } }
    const refused = await run(["mail", "admin", "approve"])
    assert.equal(refused.code, 3)
    assert.match(refused.stderr, /basalte login/)
  })

  it("une clé de lecture refusée (403) : le remède dit la clé qu'il faut", async () => {
    forced = { status: 403, body: { title: "Interdit", detail: "Cette clé ne peut pas faire cette action." } }
    const refused = await run(["mail", "templates", "create", "--name", "X"])
    assert.equal(refused.code, 3)
    assert.match(refused.stderr, /accès complet/)
  })
})
