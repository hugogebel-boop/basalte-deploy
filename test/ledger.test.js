import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, beforeEach, describe, it } from "node:test"

import { cleanEnv, onlyJson, runCli } from "./helpers.js"

// Livre comptable, réservé à l'équipe HGDC (`ledger.js`, `ledger-movements.js`, routes `staff` de
// `convex/ledger/api.ts` du module `id` de basalte) : le jeton personnel seul, l'organisation dans Basalte-Organization,
// les montants en centimes, le relevé en base64, la confirmation d'une clôture.

const TOKEN = `hgdc_pat_${"t".repeat(38)}`
const BASE = "/api/v1/org/ledger"
const section = (/** @type {string} */ title, /** @type {number} */ cents) => ({ title, lines: [{ number: "3400", label: "Prestations de services", cents }], totalCents: cents })
const STATES = {
  year: "2026",
  income: { revenue: section("Recettes", 190000), expense: { title: "Dépenses", lines: [], totalCents: 0 }, resultCents: 190000 },
  wealth: { assets: section("Actifs", 190000), debts: { title: "Dettes", lines: [], totalCents: 0 }, receivablesCents: 72000, netCents: 262000 },
  private: { contributionsCents: 0, withdrawalsCents: 747 },
  brokenAt: null,
  pending: 2,
}
const MOVEMENT = {
  id: "mvt_1",
  source: "1020",
  date: "2026-03-05",
  amountCents: 190000,
  label: "VIREMENT KFI SA",
  counterparty: null,
  reference: null,
  status: "pending",
  proposal: { account: "3400", privatePercent: 0, invoice: "hgdc-2026-015", sure: false },
}

const PDF = Buffer.from("%PDF-1.7\n%%EOF\n")
const entry = (/** @type {number} */ piece, /** @type {Record<string, unknown>} */ more) => ({
  piece,
  date: "2026-03-10",
  debit: "6570",
  credit: "2850",
  amountCents: 1470,
  label: `Pièce ${piece}`,
  origin: "bank",
  reverses: null,
  reversedBy: null,
  hash: "h",
  receipts: [],
  ...more,
})
const ENTRIES = [
  entry(1, { receipts: [{ id: "rct_1", name: "recu.pdf", size: 15 }] }),
  entry(2, {}),
  entry(3, { origin: "depreciation" }),
]

/** @type {{ method: string, path: string, organization: string | undefined, body: any }[]} */
let seen = []
const server = createServer((request, response) => {
  /** @type {Buffer[]} */
  const chunks = []
  request.on("data", (chunk) => chunks.push(chunk))
  request.on("end", () => {
    const bytes = Buffer.concat(chunks)
    const raw = bytes.toString("utf8")
    const organization = request.headers["basalte-organization"]
    const method = request.method ?? "GET"
    const path = request.url ?? ""
    seen.push({ method, path, organization: typeof organization === "string" ? organization : undefined, body: !raw ? undefined : request.headers["content-type"] === "application/json" ? JSON.parse(raw) : bytes })
    /** @param {number} status @param {unknown} [body] */
    const answer = (status, body) => {
      if (body === undefined) {
        response.writeHead(status)
        return response.end()
      }
      response.writeHead(status, { "content-type": "application/json" })
      response.end(JSON.stringify(body))
    }
    if (request.headers.authorization !== `Bearer ${TOKEN}`) return answer(401, { title: "refus" })
    if (method === "GET" && path === `${BASE}/years/2026/statements`) return answer(200, STATES)
    if (method === "GET" && path === `${BASE}/years/2026/entries`) return answer(200, { entries: ENTRIES })
    if (method === "POST" && path.includes("/receipts?")) return answer(200, { id: "rct_1" })
    if (method === "GET" && path === `${BASE}/receipts/rct_1`) {
      response.writeHead(200, { "content-type": "application/pdf", "content-disposition": "attachment; filename=\"recu.pdf\"" })
      return response.end(PDF)
    }
    if (method === "GET" && path.startsWith(`${BASE}/movements`)) return answer(200, { movements: [MOVEMENT] })
    if (method === "POST" && path === `${BASE}/movements/import`) return answer(200, { added: 3, skipped: 0 })
    if (method === "POST" && path === `${BASE}/entries`) return answer(200, { piece: 4 })
    if (method === "POST" && path.endsWith("/reverse")) return answer(200, { piece: 5 })
    if (method === "POST" && path.endsWith("/book")) return answer(200, { pieces: [6] })
    return answer(204)
  })
})
await new Promise((ready) => server.listen(0, "127.0.0.1", () => ready(null)))
const address = server.address()
const API = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`
after(() => server.close())
beforeEach(() => {
  seen = []
})

async function staffEnv() {
  const env = await cleanEnv({ BASALTE_API: API })
  const dir = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "auth.json"), JSON.stringify({ token: TOKEN, organization: "hgdc" }))
  return env
}

/** @param {string[]} args @param {string} [cwd] */
const run = async (args, cwd) => await runCli(args, { env: await staffEnv(), ...(cwd ? { cwd } : {}) })
const last = () => /** @type {(typeof seen)[number]} */ (seen.at(-1))

describe("ledger : écritures", () => {
  it("post : montant en francs envoyé en centimes, comptes vérifiés avant l'appel", async () => {
    const out = await run(["ledger", "post", "--date", "2026-01-05", "--debit", "1020", "--credit", "2800", "--amount", "5000.50", "--label", "Apport"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "Pièce 4 inscrite.\n")
    assert.deepEqual([last().method, last().path, last().organization], ["POST", `${BASE}/entries`, "hgdc"])
    assert.deepEqual(last().body, { date: "2026-01-05", debit: "1020", credit: "2800", amountCents: 500050, label: "Apport" })
    const bad = await run(["ledger", "post", "--date", "2026-01-05", "--debit", "10", "--credit", "2800", "--amount", "5", "--label", "x"])
    assert.equal(bad.code, 2)
    const badAmount = await run(["ledger", "post", "--date", "2026-01-05", "--debit", "1020", "--credit", "2800", "--amount", "5,5", "--label", "x"])
    assert.equal(badAmount.code, 2)
    assert.equal(seen.length, 1)
  })

  it("reverse : la pièce dans l'adresse, la date dans le corps", async () => {
    const out = await run(["ledger", "reverse", "2026", "12", "--date", "2026-03-31"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([last().path, last().body], [`${BASE}/years/2026/entries/12/reverse`, { date: "2026-03-31" }])
  })

  it("years close : sans --yes et sans terminal, refusé avant tout appel", async () => {
    const out = await run(["ledger", "years", "close", "2026"])
    assert.notEqual(out.code, 0)
    assert.equal(seen.length, 0)
    assert.equal((await run(["ledger", "years", "close", "2026", "--yes"])).code, 0)
    assert.equal(last().path, `${BASE}/years/2026/close`)
  })

  it("statements : les états lisibles, et l'objet de l'API en --json", async () => {
    const out = await run(["ledger", "statements", "2026"])
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /Résultat : 1.900\.00 CHF/)
    assert.match(out.stdout, /Chaîne des pièces : intacte\./)
    assert.match(out.stdout, /2 mouvements attendent d'être triés/)
    assert.deepEqual(onlyJson((await run(["ledger", "statements", "2026", "--json"])).stdout), { ok: true, ...STATES })
  })
})

describe("ledger : relevés et tri", () => {
  it("import : le fichier en base64, son nom, la source ; --source obligatoire et fermée", async () => {
    const env = await staffEnv()
    const dir = /** @type {string} */ (env.XDG_CONFIG_HOME)
    await writeFile(join(dir, "mars.mt940"), ":20:TEST\r\n")
    const out = await runCli(["ledger", "import", "mars.mt940", "--source", "1020"], { env, cwd: dir })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "3 mouvements ajoutés, 0 déjà connus.\n")
    assert.deepEqual(last().body, { source: "1020", fileName: "mars.mt940", content: Buffer.from(":20:TEST\r\n").toString("base64") })
    assert.equal((await runCli(["ledger", "import", "mars.mt940"], { env, cwd: dir })).code, 2)
    assert.equal((await runCli(["ledger", "import", "mars.mt940", "--source", "1000"], { env, cwd: dir })).code, 2)
    assert.equal((await runCli(["ledger", "import", "absent.xml", "--source", "1020"], { env, cwd: dir })).code, 2)
  })

  it("movements : une ligne par mouvement avec la proposition ; à trier par défaut", async () => {
    const out = await run(["ledger", "movements"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(last().path, `${BASE}/movements?status=pending`)
    assert.match(out.stdout, /mvt_1 +2026-03-05 +1020 .+VIREMENT KFI SA +→ 3400 hgdc-2026-015 \?/)
  })

  it("book : compte, part privée et facture par son numéro", async () => {
    const out = await run(["ledger", "book", "mvt_1", "--account", "3400", "--invoice", "hgdc-2026-015"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual([last().path, last().body], [`${BASE}/movements/mvt_1/book`, { account: "3400", privatePercent: 0, invoice: "hgdc-2026-015" }])
    assert.equal((await run(["ledger", "book", "mvt_1", "--account", "6510", "--private", "120"])).code, 2)
  })

  it("rules add et assets add : corps des schémas du livre", async () => {
    await run(["ledger", "rules", "add", "--pattern", "swisscom", "--account", "6510", "--private", "30"])
    assert.deepEqual(last().body, { pattern: "swisscom", account: "6510", privatePercent: 30 })
    await run(["ledger", "assets", "add", "--account", "1520", "--label", "Portable", "--cost", "2499", "--date", "2026-04-01"])
    assert.deepEqual(last().body, { account: "1520", label: "Portable", costCents: 249900, boughtOn: "2026-04-01" })
  })
})

describe("ledger : justificatifs", () => {
  it("receipts list : les pièces sans justificatif avec --missing, le compte des pièces justifiées", async () => {
    const all = await run(["ledger", "receipts", "list", "2026"])
    assert.equal(all.code, 0, all.stderr)
    assert.match(all.stdout, /recu\.pdf \(rct_1\)/)
    assert.match(all.stdout, /à joindre/)
    assert.match(all.stderr, /1 pièces justifiées sur 2/)
    const missing = onlyJson((await run(["ledger", "receipts", "list", "2026", "--missing", "--json"])).stdout)
    assert.deepEqual([missing.expected, missing.missing, missing.entries.map((/** @type {{ piece: number }} */ e) => e.piece)], [2, 1, [2]])
  })

  it("receipts attach : les octets du PDF tels quels, son nom dans la requête ; un fichier absent refusé avant l'appel", async () => {
    const env = await staffEnv()
    const dir = /** @type {string} */ (env.XDG_CONFIG_HOME)
    await writeFile(join(dir, "Reçu mars.pdf"), PDF)
    const out = await runCli(["ledger", "receipts", "attach", "2026", "2", "Reçu mars.pdf"], { env, cwd: dir })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(last().path, `${BASE}/years/2026/entries/2/receipts?name=Re%C3%A7u+mars.pdf`)
    assert.deepEqual(last().body, PDF)
    const absent = await runCli(["ledger", "receipts", "attach", "2026", "2", "absent.pdf"], { env, cwd: dir })
    assert.equal(absent.code, 2)
    assert.equal(seen.length, 1)
  })

  it("receipts download : le PDF écrit sous son nom ; remove demande --yes", async () => {
    const env = await staffEnv()
    const dir = /** @type {string} */ (env.XDG_CONFIG_HOME)
    const out = await runCli(["ledger", "receipts", "download", "rct_1"], { env, cwd: dir })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /recu\.pdf/)
    assert.notEqual((await run(["ledger", "receipts", "remove", "rct_1"])).code, 0)
    assert.equal((await run(["ledger", "receipts", "remove", "rct_1", "--yes"])).code, 0)
    assert.deepEqual([last().method, last().path], ["DELETE", `${BASE}/receipts/rct_1`])
  })
})
