import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, describe, it } from "node:test"

import { cleanEnv, onlyJson, runCli } from "./helpers.js"

// Jeton personnel (`hgdc_pat_…`, ADR 0030 du dépôt basalte) : une connexion pour toutes les organisations, choisie par
// --org, BASALTE_ORG, le lien du dossier ou `basalte switch`, envoyée dans l'en-tête Basalte-Organization.

const TOKEN = `hgdc_pat_${"a".repeat(38)}`
const ME = {
  user: { id: "u1", name: "Hugo", email: "h@example.ch", staff: true },
  token: { name: "CLI basalte (toutes mes organisations)", preview: "hgdc_pat_…aaaa", expires_at: "2027-03-01T00:00:00.000Z" },
  organizations: [
    { id: "o1", slug: "hgdc", name: "HGDC", role: "owner", admin: true },
    { id: "o2", slug: "kfisa", name: "KFISA", role: "owner", admin: true },
    { id: "o3", slug: "club", name: "Club", role: "member", admin: false },
  ],
}

/** @type {{ path: string, organization: string | undefined }[]} */
const seen = []
const server = createServer((request, response) => {
  const organization = request.headers["basalte-organization"]
  seen.push({ path: request.url ?? "", organization: typeof organization === "string" ? organization : undefined })
  const json = (/** @type {number} */ status, /** @type {unknown} */ body) => {
    response.writeHead(status, { "content-type": "application/json" })
    response.end(JSON.stringify(body))
  }
  if (request.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { title: "refus" })
  if (request.url === "/api/v1/me") return json(200, ME)
  if (request.url?.startsWith("/api/v1/status/monitors")) return json(200, { data: [], has_more: false })
  return json(404, { title: "introuvable" })
})
await new Promise((ready) => server.listen(0, "127.0.0.1", () => ready(null)))
const address = server.address()
const API = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`
after(() => server.close())

/** Un poste connecté par jeton personnel, avec l'organisation par défaut donnée. @param {string} [organization] */
async function personal(organization) {
  const env = await cleanEnv({ BASALTE_API: API })
  const dir = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "auth.json"), JSON.stringify({ token: TOKEN, ...(organization ? { organization } : {}) }))
  return { env, file: join(dir, "auth.json") }
}

describe("jeton personnel", () => {
  it("sans organisation choisie : erreur d'usage qui dit comment la choisir", async () => {
    const { env } = await personal()
    const out = await runCli(["status", "monitors", "list"], { env })
    assert.equal(out.code, 2, out.stderr)
    assert.match(out.stderr, /basalte switch <slug>/)
  })

  it("--org, puis BASALTE_ORG, puis l'organisation par défaut, dans l'en-tête Basalte-Organization", async () => {
    const { env } = await personal("hgdc")
    seen.length = 0
    assert.equal((await runCli(["status", "monitors", "list", "--org", "kfisa"], { env })).code, 0)
    assert.equal((await runCli(["status", "monitors", "list"], { env: { ...env, BASALTE_ORG: "o2" } })).code, 0)
    assert.equal((await runCli(["status", "monitors", "list"], { env })).code, 0)
    assert.deepEqual(
      seen.map((call) => call.organization),
      ["kfisa", "o2", "hgdc"],
    )
  })

  it("orgs : la liste et la marque de l'organisation par défaut", async () => {
    const { env } = await personal("kfisa")
    const out = await runCli(["orgs"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /\* kfisa/)
    assert.match(out.stdout, /club .*lecture seule pour la CLI/)
    const json = onlyJson((await runCli(["orgs", "--json"], { env })).stdout)
    assert.equal(json.data.length, 3)
  })

  it("switch : enregistre une organisation où la personne est admin, refuse les autres", async () => {
    const { env, file } = await personal()
    assert.equal((await runCli(["switch", "kfisa"], { env })).code, 0)
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { token: TOKEN, organization: "kfisa" })
    const member = await runCli(["switch", "club"], { env })
    assert.equal(member.code, 3)
    assert.match(member.stderr, /pas admin de Club/)
    assert.equal((await runCli(["switch", "inconnue"], { env })).code, 4)
  })

  it("whoami : la personne, l'équipe, les organisations et celle par défaut, sans le jeton", async () => {
    const { env } = await personal("hgdc")
    const out = await runCli(["whoami"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /Hugo \(h@example\.ch\), équipe HGDC/)
    assert.match(out.stdout, /Organisations\s+: hgdc, kfisa/)
    assert.match(out.stdout, /Par défaut\s+: hgdc/)
    assert.ok(!out.stdout.includes(TOKEN) && !out.stderr.includes(TOKEN))
  })

  it("une clé de module n'envoie jamais d'organisation", async () => {
    const env = await cleanEnv({ BASALTE_API: API, BASALTE_STATUS_TOKEN: "hgdc_status_x", BASALTE_ORG: "hgdc" })
    seen.length = 0
    await runCli(["status", "monitors", "list"], { env })
    assert.equal(seen[0]?.organization, undefined)
  })
})
