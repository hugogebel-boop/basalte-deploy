import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, beforeEach, describe, it } from "node:test"

import { parseDuration } from "../src/commands/tickets-boards.js"
import { cleanEnv, onlyJson, runCli } from "./helpers.js"

// Tickets, réservés à l'équipe HGDC (`tickets.js`, `tickets-boards.js`, routes `staff` de `convex/tickets/api.ts` du
// module `id` de basalte) : le jeton personnel seul, en lecture comme en écriture, l'organisation dans
// Basalte-Organization, les noms de champs des schémas de Tickets, la confirmation d'une suppression.

const TOKEN = `hgdc_pat_${"t".repeat(38)}`
const BASE = "/api/v1/org/tickets"

const BOARD = {
  id: "brd_1",
  slug: "basalte",
  name: "Basalte",
  key: "BAS",
  group: "produit",
  state: "actif",
  hue: 296,
  description: null,
  folder: null,
  hourlyRateCents: 12000,
  links: [{ label: "Dépôt", url: "https://github.com/exemple/basalte" }],
  client: null,
  open: 2,
}
const item = (/** @type {number} */ number, /** @type {Record<string, unknown>} */ more = {}) => ({
  id: `itm_${number}`,
  key: `BAS-${number}`,
  number,
  title: `Ticket ${number}`,
  detail: null,
  type: "tache",
  status: "afaire",
  priority: "normale",
  parentId: null,
  version: null,
  link: null,
  dueOn: null,
  steps: [],
  assignee: null,
  report: null,
  order: number,
  doneAt: null,
  createdAt: Date.UTC(2026, 11, 1, 12),
  ...more,
})
const ITEMS = [
  item(1, { type: "bug", status: "encours", assignee: "Claude", priority: "haute" }),
  item(2, { steps: [{ label: "Maquette", done: false }, { label: "Contenu", done: false }], detail: "Le détail." }),
]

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
    if (method === "GET" && path === `${BASE}/boards`) return answer(200, { boards: [BOARD] })
    if (method === "GET" && path === `${BASE}/boards/basalte`) return answer(200, BOARD)
    if (method === "POST" && path === `${BASE}/boards`) return answer(200, { board: "kfi" })
    if (method === "GET" && path.startsWith(`${BASE}/boards/basalte/items`)) return answer(200, { items: ITEMS })
    if (method === "POST" && path === `${BASE}/boards/basalte/items`) return answer(200, { key: "BAS-3" })
    if (method === "GET" && path === `${BASE}/items/BAS-2`) return answer(200, ITEMS[1])
    if (method === "GET" && path === `${BASE}/boards/basalte/time`)
      return answer(200, {
        entries: [
          { id: "tim_1", date: "2026-12-04", minutes: 90, item: { id: "itm_1", key: "BAS-1", title: "Ticket 1" }, note: "Export", billable: true },
          { id: "tim_2", date: "2026-12-03", minutes: 45, item: null, note: null, billable: false },
        ],
      })
    if (method === "POST" && path === `${BASE}/boards/basalte/time`) return answer(200, { id: "tim_3" })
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

/** Un poste connecté par le jeton personnel d'un compte de l'équipe, organisation par défaut `hgdc`. */
async function staffEnv() {
  const env = await cleanEnv({ BASALTE_API: API })
  const dir = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "auth.json"), JSON.stringify({ token: TOKEN, organization: "hgdc" }))
  return env
}

/** @param {string[]} args */
const run = async (args) => await runCli(args, { env: await staffEnv() })
const last = () => /** @type {(typeof seen)[number]} */ (seen.at(-1))

describe("tickets : projets suivis", () => {
  it("projects list : une ligne par projet ; --json rend l'objet de l'API ; l'organisation dans l'en-tête", async () => {
    const out = await run(["tickets", "projects", "list"])
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /^basalte {2}BAS {2}Basalte {2}produit {2}actif {2}2 ouverts\n$/)
    assert.deepEqual([last().method, last().path, last().organization], ["GET", `${BASE}/boards`, "hgdc"])
    const json = await run(["tickets", "projects", "list", "--json", "--org", "kfisa"])
    assert.deepEqual(onlyJson(json.stdout), { ok: true, boards: [BOARD] })
    assert.equal(last().organization, "kfisa")
  })

  it("projects get : les champs, le taux en francs, les liens", async () => {
    const out = await run(["tickets", "projects", "get", "basalte"])
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /Taux horaire +: 120\.00 CHF/)
    assert.match(out.stdout, /Dépôt : https:\/\/github\.com\/exemple\/basalte/)
  })

  it("projects create : nom, clé, groupe obligatoires ; teinte par défaut, taux en centimes, liens", async () => {
    const out = await run(["tickets", "projects", "create", "--name", "Site KFI", "--key", "KFI", "--group", "client", "--rate", "120.50", "--link", "Site;https://kfi.ch"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "kfi\n")
    assert.deepEqual(last().body, {
      hue: 296,
      name: "Site KFI",
      key: "KFI",
      group: "client",
      hourlyRateCents: 12050,
      links: [{ label: "Site", url: "https://kfi.ch" }],
    })
    for (const args of [
      ["tickets", "projects", "create", "--name", "X", "--key", "XX"],
      ["tickets", "projects", "create", "--name", "X", "--key", "XX", "--group", "perso"],
      ["tickets", "projects", "create", "--name", "X", "--key", "XX", "--group", "client", "--hue", "400"],
    ])
      assert.equal((await run(args)).code, 2, args.join(" "))
    assert.equal(seen.length, 1)
  })

  it("projects update : seulement les options données, un texte vide vide le champ ; rien à changer : usage", async () => {
    const out = await run(["tickets", "projects", "update", "basalte", "--state", "pause", "--client", "", "--rate", ""])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([last().method, last().path, last().body], ["PATCH", `${BASE}/boards/basalte`, { clientOrganizationId: null, hourlyRateCents: null, state: "pause" }])
    assert.equal((await run(["tickets", "projects", "update", "basalte"])).code, 2)
  })
})

describe("tickets : tickets", () => {
  it("list : l'état part au serveur, le type et la personne se filtrent dans la CLI", async () => {
    const out = await run(["tickets", "list", "basalte", "--status", "encours", "--type", "bug", "--assignee", "claude"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(last().path, `${BASE}/boards/basalte/items?status=encours`)
    assert.equal(out.stdout, "BAS-1  en cours  bug  haute    Claude  Ticket 1\n")
    const json = await run(["tickets", "list", "basalte", "--type", "tache", "--json"])
    assert.deepEqual(onlyJson(json.stdout).items.map((/** @type {{ key: string }} */ i) => i.key), ["BAS-2"])
    assert.equal(last().path, `${BASE}/boards/basalte/items`)
    assert.equal((await run(["tickets", "list", "basalte", "--status", "termine"])).code, 2)
  })

  it("get : les champs, les étapes numérotées, le détail", async () => {
    const out = await run(["tickets", "get", "BAS-2"])
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /Clé +: BAS-2/)
    assert.match(out.stdout, /1\. \[ \] Maquette\n2\. \[ \] Contenu\n\nLe détail\./)
  })

  it("create : la clé sur stdout, les noms de champs des schémas, les étapes à cocher", async () => {
    const out = await run(["tickets", "create", "basalte", "--title", "Page tarifs", "--type", "idee", "--due", "2026-12-31", "--assignee", "claude", "--parent", "itm_9", "--step", "Maquette", "--step", "Contenu", "--number", "42"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "BAS-3\n")
    assert.deepEqual(last(), {
      method: "POST",
      path: `${BASE}/boards/basalte/items`,
      organization: "hgdc",
      body: {
        title: "Page tarifs",
        type: "idee",
        dueOn: "2026-12-31",
        assignee: "claude",
        parentId: "itm_9",
        steps: [{ label: "Maquette", done: false }, { label: "Contenu", done: false }],
        number: 42,
      },
    })
    assert.equal((await run(["tickets", "create", "basalte", "--type", "bug"])).code, 2, "sans --title")
    assert.equal(seen.length, 1)
  })

  it("update : --done-step et --step relisent les étapes et renvoient la liste entière ; un texte vide vide le champ", async () => {
    const out = await run(["tickets", "update", "BAS-2", "--status", "encours", "--due", "", "--done-step", "2", "--step", "Relecture"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(
      seen.map((call) => [call.method, call.path]),
      [["GET", `${BASE}/items/BAS-2`], ["PATCH", `${BASE}/items/BAS-2`]],
    )
    assert.deepEqual(last().body, {
      status: "encours",
      dueOn: null,
      steps: [{ label: "Maquette", done: false }, { label: "Contenu", done: true }, { label: "Relecture", done: false }],
    })
    const onlyStep = await run(["tickets", "update", "BAS-2", "--done-step", "1"])
    assert.equal(onlyStep.code, 0, onlyStep.stderr)
    assert.deepEqual(last().body, { steps: [{ label: "Maquette", done: true }, { label: "Contenu", done: false }] })
    const missing = await run(["tickets", "update", "BAS-2", "--done-step", "5"])
    assert.equal(missing.code, 2)
    assert.match(missing.stderr, /pas d'étape 5/)
    const simple = await run(["tickets", "update", "BAS-2", "--assignee", "Hugo", "--report", "Fait.", "--json"])
    assert.deepEqual(onlyJson(simple.stdout), { ok: true, key: "BAS-2", updated: true })
    assert.deepEqual(last().body, { assignee: "Hugo", report: "Fait." })
    assert.equal((await run(["tickets", "update", "BAS-2"])).code, 2, "rien à changer")
  })

  it("done : état fait et compte rendu, --report obligatoire", async () => {
    const out = await run(["tickets", "done", "BAS-1", "--report", "Corrigé et testé."])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([last().method, last().path, last().body], ["PATCH", `${BASE}/items/BAS-1`, { status: "fait", report: "Corrigé et testé." }])
    seen = []
    assert.equal((await run(["tickets", "done", "BAS-1"])).code, 2)
    assert.equal(seen.length, 0)
  })

  it("delete : --yes hors terminal, rien d'envoyé sans lui", async () => {
    const refused = await run(["tickets", "delete", "BAS-1"])
    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /sans retour[\s\S]*--yes/)
    assert.equal(seen.length, 0)
    const out = await run(["tickets", "delete", "BAS-1", "--yes"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([last().method, last().path], ["DELETE", `${BASE}/items/BAS-1`])
  })
})

describe("tickets : heures", () => {
  it("time list : une ligne par saisie, le total sur stderr", async () => {
    const out = await run(["tickets", "time", "list", "basalte"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "tim_1  2026-12-04  1 h 30  BAS-1  facturable      Export\ntim_2  2026-12-03  45 min         non facturable\n")
    assert.match(out.stderr, /Total : 2 h 15/)
  })

  it("time log : --duration ou --minutes, le ticket par sa clé, --no-billable ; l'identifiant sur stdout", async () => {
    const out = await run(["tickets", "time", "log", "basalte", "--duration", "1h30", "--date", "2026-12-04", "--ticket", "BAS-1", "--note", "Export", "--no-billable"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "tim_3\n")
    assert.deepEqual(last().body, { date: "2026-12-04", minutes: 90, ticket: "BAS-1", note: "Export", billable: false })
    const today = await run(["tickets", "time", "log", "basalte", "--minutes", "45"])
    assert.equal(today.code, 0, today.stderr)
    assert.match(/** @type {{ date: string }} */ (last().body).date, /^\d{4}-\d{2}-\d{2}$/)
    seen = []
    for (const args of [
      ["tickets", "time", "log", "basalte"],
      ["tickets", "time", "log", "basalte", "--minutes", "30", "--duration", "1h"],
      ["tickets", "time", "log", "basalte", "--duration", "25h"],
    ])
      assert.equal((await run(args)).code, 2, args.join(" "))
    assert.equal(seen.length, 0)
  })

  it("parseDuration : les saisies de la console", () => {
    assert.deepEqual(["1h30", "1:30", "1.5", "1,5", "90m", "90 min", "2", "0", "25h"].map(parseDuration), [90, 90, 90, 90, 90, 90, 120, null, null])
  })

  it("time delete : --yes hors terminal", async () => {
    assert.equal((await run(["tickets", "time", "delete", "tim_1"])).code, 2)
    const out = await run(["tickets", "time", "delete", "tim_1", "--yes"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([last().method, last().path], ["DELETE", `${BASE}/time/tim_1`])
  })
})

describe("tickets : accès", () => {
  it("un refus du serveur (403) dit que c'est réservé à l'équipe HGDC ; 404 : code 4", async () => {
    forced = { status: 403, body: { title: "Interdit", detail: "Réservé à l'équipe HGDC, par son jeton personnel." } }
    const refused = await run(["tickets", "projects", "list"])
    assert.notEqual(refused.code, 0)
    assert.match(refused.stderr, /Réservé à l'équipe HGDC : connecte-toi avec `basalte login`/)
    forced = { status: 404, body: { title: "Introuvable", detail: "Ce ticket est introuvable." } }
    assert.equal((await run(["tickets", "get", "BAS-99"])).code, 4)
  })

  it("une clé de module seule : rien d'envoyé, même pour une lecture (code 3)", async () => {
    const env = await cleanEnv({ BASALTE_API: API, BASALTE_TOKEN: `hgdc_host_${"c".repeat(38)}` })
    const out = await runCli(["tickets", "list", "basalte"], { env })
    assert.equal(out.code, 3)
    assert.match(out.stderr, /Aucun jeton personnel[\s\S]*Réservé à l'équipe HGDC/)
    assert.equal(seen.length, 0)
  })
})
