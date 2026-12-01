import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, beforeEach, describe, it } from "node:test"

import { cleanEnv, onlyJson, runCli } from "./helpers.js"

// Écritures de Facturation, réservées à l'équipe HGDC (`billing-writes.js`, routes `staff` du module `id` de basalte,
// ADR 0030) : le jeton personnel seul, l'organisation dans Basalte-Organization, la confirmation de ce qui ne se
// rattrape pas (supprimer, annuler, publier, émettre).

const TOKEN = `hgdc_pat_${"b".repeat(38)}`
const BASE = "/api/v1/org/billing"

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
    if (method === "POST" && path === `${BASE}/invoices`) return answer(200, { id: "inv_1" })
    if (method === "POST" && path === `${BASE}/invoices/inv_1/publish`) return answer(200, { number: "hgdc-2026-007" })
    if (method === "POST" && path === `${BASE}/schedules`) return answer(200, { id: "sch_1" })
    if (method === "POST" && path === `${BASE}/schedules/sch_1/issue`) return answer(200, { ok: true, invoiceId: "inv_9" })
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

describe("billing : écritures de l'équipe HGDC", () => {
  it("invoices create : les lignes en centimes, l'échéance à midi UTC, l'organisation dans l'en-tête", async () => {
    const out = await run(["billing", "invoices", "create", "--line", "Site web;2;1500.50", "--due", "2026-12-31", "--subject", "Refonte", "--org", "acme"])
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "inv_1\n")
    assert.deepEqual(last(), {
      method: "POST",
      path: `${BASE}/invoices`,
      organization: "acme",
      body: { lines: [{ label: "Site web", quantity: 2, unitPriceCents: 150050 }], dueAt: Date.UTC(2026, 11, 31, 12), note: "", subject: "Refonte" },
    })
  })

  it("invoices create sans ligne, ou une ligne illisible : erreur d'usage, rien d'envoyé", async () => {
    assert.equal((await run(["billing", "invoices", "create"])).code, 2)
    const bad = await run(["billing", "invoices", "create", "--line", "Site;1;mille"])
    assert.equal(bad.code, 2)
    assert.match(bad.stderr, /montant en francs illisible/)
    assert.equal(seen.length, 0)
  })

  it("invoices update remplace le brouillon (PATCH) ; publish demande --yes et rend le numéro", async () => {
    const updated = await run(["billing", "invoices", "update", "inv_1", "--line", "Site;1;100", "--due", "2027-01-15", "--json"])
    assert.equal(updated.code, 0, updated.stderr)
    assert.deepEqual(onlyJson(updated.stdout), { ok: true, id: "inv_1", updated: true })
    assert.equal(last().method, "PATCH")
    assert.equal(last().organization, "kfisa")
    const refused = await run(["billing", "invoices", "publish", "inv_1"])
    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /numéro légal[\s\S]*--yes/)
    assert.equal(seen.length, 1)
    const published = await run(["billing", "invoices", "publish", "inv_1", "--yes"])
    assert.equal(published.code, 0, published.stderr)
    assert.equal(published.stdout, "hgdc-2026-007\n")
    assert.equal(last().path, `${BASE}/invoices/inv_1/publish`)
  })

  it("gestes sans corps : la bonne adresse, une phrase ; --yes pour supprimer et annuler", async () => {
    /** @type {[string[], string, string][]} */
    const cases = [
      [["billing", "invoices", "render", "inv_1"], "POST", "/invoices/inv_1/render"],
      [["billing", "invoices", "paid", "inv_1"], "POST", "/invoices/inv_1/paid"],
      [["billing", "invoices", "unpaid", "inv_1"], "POST", "/invoices/inv_1/unpaid"],
      [["billing", "invoices", "cancel", "inv_1", "--yes"], "POST", "/invoices/inv_1/cancel"],
      [["billing", "invoices", "delete", "inv_1", "--yes"], "DELETE", "/invoices/inv_1"],
      [["billing", "contracts", "cancel", "ctr_1", "--yes"], "POST", "/contracts/ctr_1/cancel"],
      [["billing", "schedules", "delete", "sch_1", "--yes"], "DELETE", "/schedules/sch_1"],
      [["billing", "files", "delete", "fil_1", "--yes"], "DELETE", "/files/fil_1"],
    ]
    for (const [args, method, path] of cases) {
      const out = await run(args)
      assert.equal(out.code, 0, `${args.join(" ")} : ${out.stderr}`)
      assert.match(out.stderr, /\.\n$/, args.join(" "))
      assert.deepEqual([last().method, last().path, last().body], [method, `${BASE}${path}`, undefined], args.join(" "))
    }
    for (const args of [["billing", "invoices", "cancel", "inv_1"], ["billing", "files", "delete", "fil_1"], ["billing", "schedules", "issue", "sch_1"]])
      assert.equal((await run(args)).code, 2, args.join(" "))
  })

  it("contracts request : l'admin du client qui signe", async () => {
    const out = await run(["billing", "contracts", "request", "ctr_1", "--signer", "user_ada"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(last().body, { signerUserId: "user_ada" })
    assert.equal(last().path, `${BASE}/contracts/ctr_1/signature`)
    assert.equal((await run(["billing", "contracts", "request", "ctr_1"])).code, 2, "--signer manquant")
  })

  it("schedules : création, modification, pause, reprise, émission", async () => {
    const created = await run(["billing", "schedules", "create", "--cadence", "1", "--due-days", "30", "--line", "Hébergement;1;49", "--day", "5", "--no-email"])
    assert.equal(created.code, 0, created.stderr)
    assert.equal(created.stdout, "sch_1\n")
    assert.deepEqual(last().body, {
      cadenceMonths: 1,
      issueDay: 5,
      dueDays: 30,
      lines: [{ label: "Hébergement", quantity: 1, unitPriceCents: 4900 }],
      sendByEmail: false,
      note: "",
    })
    assert.equal((await run(["billing", "schedules", "create", "--cadence", "1"])).code, 2, "sans délai ni ligne")
    const updated = await run(["billing", "schedules", "update", "sch_1", "--cadence", "12", "--due-days", "30", "--line", "Hébergement;1;490"])
    assert.equal(updated.code, 0, updated.stderr)
    assert.equal(last().method, "PATCH")
    for (const [verb, active] of /** @type {const} */ ([["disable", false], ["enable", true]])) {
      const out = await run(["billing", "schedules", verb, "sch_1"])
      assert.equal(out.code, 0, out.stderr)
      assert.deepEqual([last().method, last().path, last().body], ["PUT", `${BASE}/schedules/sch_1/active`, { active }])
    }
    const issued = await run(["billing", "schedules", "issue", "sch_1", "--yes", "--json"])
    assert.equal(issued.code, 0, issued.stderr)
    assert.deepEqual(onlyJson(issued.stdout), { ok: true, invoiceId: "inv_9" })
  })

  it("profile set : l'adresse complète, la Suisse par défaut", async () => {
    const out = await run(["billing", "profile", "set", "--name", "KFI SA", "--street", "Rue du Lac", "--number", "1", "--postal-code", "1000", "--locality", "Lausanne", "--email", "compta@kfi.ch", "--uid", "CHE-123.456.789"])
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(last(), {
      method: "PUT",
      path: `${BASE}/profile`,
      organization: "kfisa",
      body: {
        address: { name: "KFI SA", street: "Rue du Lac", number: "1", extra: "", postalCode: "1000", locality: "Lausanne", country: "CH" },
        email: "compta@kfi.ch",
        uid: "CHE-123.456.789",
      },
    })
  })

  it("un refus du serveur (403) dit que c'est réservé à l'équipe HGDC ; un 422 donne le champ", async () => {
    forced = { status: 403, body: { title: "Interdit", detail: "Réservé à l'équipe HGDC, par son jeton personnel." } }
    const refused = await run(["billing", "invoices", "paid", "inv_1"])
    assert.notEqual(refused.code, 0)
    assert.match(refused.stderr, /Réservé à l'équipe HGDC : connecte-toi avec `basalte login`/)
    forced = { status: 422, body: { title: "Invalide", detail: "Le montant à payer doit être positif.", errors: { lines: "Le montant à payer doit être positif." } } }
    const invalid = await run(["billing", "invoices", "create", "--line", "Site;1;0"])
    assert.notEqual(invalid.code, 0)
    assert.match(invalid.stderr, /lines : Le montant à payer doit être positif\./)
  })

  it("une clé de module seule : aucune écriture, rien d'envoyé (code 3)", async () => {
    const env = await cleanEnv({ BASALTE_API: API, BASALTE_TOKEN: `hgdc_host_${"c".repeat(38)}` })
    const out = await runCli(["billing", "invoices", "paid", "inv_1"], { env })
    assert.equal(out.code, 3)
    assert.match(out.stderr, /Aucun jeton personnel[\s\S]*Réservé à l'équipe HGDC/)
    assert.equal(seen.length, 0)
  })
})
