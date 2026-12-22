import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, beforeEach, describe, it } from "node:test"

import { cleanEnv, runCli } from "./helpers.js"

// Contacts et fiche d'un projet suivi (`contacts.js`, `tickets-sheet.js`) : jeton personnel de l'équipe, noms de champs
// des schémas de l'API, filtres joués par la CLI, champ vidé par un texte vide, confirmation d'une suppression.

const TOKEN = `hgdc_pat_${"t".repeat(38)}`
const CONTACTS = "/api/v1/org/contacts"
const SHEET = "/api/v1/org/tickets/boards/exemple/sheet"

const contact = (/** @type {string} */ id, /** @type {Record<string, unknown>} */ more = {}) => ({
  id, name: id, company: null, email: null, phone: null, status: "client", form: "vous", boards: [], tags: [],
  lastContactOn: null, nextStep: null, followUpOn: null, note: null, ...more,
})
const PEOPLE = [
  contact("anne", { tags: ["Vœux 2026"], email: "anne@exemple.ch", boards: [{ slug: "exemple", name: "Exemple" }] }),
  contact("bob", { status: "prospect", followUpOn: "2020-01-01" }),
  contact("cleo", { followUpOn: "2999-01-01" }),
]
const EMPTY = { pitch: null, start: null, work: null, effort: null, result: null, advice: null, angles: null, published: null, where: null }

/** @type {{ method: string, path: string, organization: unknown, body: unknown }[]} */
let seen = []
const server = createServer((request, response) => {
  let raw = ""
  request.on("data", (chunk) => (raw += chunk))
  request.on("end", () => {
    const method = request.method ?? "GET"
    const path = request.url ?? ""
    seen.push({ method, path, organization: request.headers["basalte-organization"], body: raw ? JSON.parse(raw) : undefined })
    const body =
      request.headers.authorization !== `Bearer ${TOKEN}` ? undefined
      : method === "GET" && path === CONTACTS ? { contacts: PEOPLE }
      : method === "POST" && path === CONTACTS ? { id: "dan" }
      : method === "GET" && path === SHEET ? { ...EMPTY, pitch: "Un site clair.", year: 2026, citable: false, images: [{ id: "i", name: "Accueil", url: "https://exemple.ch/a.png" }], updatedAt: null }
      : undefined
    response.writeHead(body ? 200 : 204, body ? { "content-type": "application/json" } : {})
    response.end(body ? JSON.stringify(body) : undefined)
  })
})
await new Promise((ready) => server.listen(0, "127.0.0.1", () => ready(null)))
const address = server.address()
const API = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`
after(() => server.close())
beforeEach(() => {
  seen = []
})

/** @param {string[]} args */
async function run(args) {
  const env = await cleanEnv({ BASALTE_API: API })
  const dir = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "auth.json"), JSON.stringify({ token: TOKEN, organization: "hgdc" }))
  return await runCli(args, { env })
}
/** @param {string[]} args */
const names = async (args) => {
  const out = await run(["contacts", "list", "--json", ...args])
  assert.equal(out.code, 0, out.stderr)
  return JSON.parse(out.stdout).contacts.map((/** @type {{ id: string }} */ c) => c.id)
}

describe("contacts", () => {
  it("list : tous, ou filtrés par étiquette (casse et accents libres), projet, statut, relance due", async () => {
    assert.deepEqual(await names([]), ["anne", "bob", "cleo"])
    assert.equal(seen[0]?.organization, "hgdc")
    assert.deepEqual(await names(["--tag", "voeux 2026"]), ["anne"])
    assert.deepEqual(await names(["--project", "exemple"]), ["anne"])
    assert.deepEqual(await names(["--status", "prospect"]), ["bob"])
    assert.deepEqual(await names(["--due"]), ["bob"])
    assert.equal((await run(["contacts", "list", "--status", "ami"])).code, 2)
  })

  it("create : les champs de l'API, l'identifiant en sortie ; sans nom, aucun appel", async () => {
    const out = await run(["contacts", "create", "--name", "Dan", "--project", "exemple", "--tag", "A", "--tag", "B", "--follow-up", "2027-01-10"])
    assert.equal(out.stdout, "dan\n", out.stderr)
    assert.deepEqual(seen.at(-1)?.body, { name: "Dan", boards: ["exemple"], tags: ["A", "B"], followUpOn: "2027-01-10" })
    seen = []
    assert.equal((await run(["contacts", "create", "--email", "a@exemple.ch"])).code, 2)
    assert.equal(seen.length, 0)
  })

  it("update : un texte vide vide le champ ; sans changement, aucun appel", async () => {
    const out = await run(["contacts", "update", "anne", "--follow-up", "", "--tag", ""])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([seen.at(-1)?.method, seen.at(-1)?.path, seen.at(-1)?.body], ["PATCH", `${CONTACTS}/anne`, { followUpOn: null, tags: [] }])
    seen = []
    assert.equal((await run(["contacts", "update", "anne"])).code, 2)
    assert.equal(seen.length, 0)
  })

  it("delete : refusé sans --yes hors d'un terminal", async () => {
    assert.notEqual((await run(["contacts", "delete", "anne"])).code, 0)
    assert.equal(seen.filter(({ method }) => method === "DELETE").length, 0)
    assert.equal((await run(["contacts", "delete", "anne", "--yes"])).code, 0)
    assert.deepEqual([seen.at(-1)?.method, seen.at(-1)?.path], ["DELETE", `${CONTACTS}/anne`])
  })
})

describe("tickets sheet : fiche d'un projet suivi", () => {
  it("get : du Markdown, sans les rubriques vides", async () => {
    const out = await run(["tickets", "sheet", "get", "exemple"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "# exemple\n\nAnnée : 2026\nNe pas nommer le client en public.\n\n## En une phrase\n\nUn site clair.\n\n## Images\n\n- Accueil : https://exemple.ch/a.png\n")
  })

  it("update : seulement les rubriques données ; un texte vide la vide", async () => {
    const out = await run(["tickets", "sheet", "update", "exemple", "--pitch", "Neuf", "--angles", "", "--year", "2026", "--citable"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([seen.at(-1)?.method, seen.at(-1)?.path, seen.at(-1)?.body], ["PATCH", SHEET, { pitch: "Neuf", angles: null, year: 2026, citable: true }])
    assert.equal((await run(["tickets", "sheet", "update", "exemple", "--citable", "--not-citable"])).code, 2)
  })
})
