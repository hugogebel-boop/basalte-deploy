// Contacts d'E-mails (0.10.0), sur l'exécutable, contre la fausse API : import (CSV et JSON, lots de 500, échec d'un
// lot et reprise, essai, contacts invalides), champs libres, suppression d'une liste, 403 d'une clé d'envoi.

import assert from "node:assert/strict"
import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"

import { assertFullKeyRemedy, bodies, commandCases, mailSetup, onlyJson, runCli } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

const DIR = await mkdtemp(join(tmpdir(), "basalte-import-"))
/** Un fichier du dossier de test. @param {string} name @param {string} text */
const file = async (name, text) => {
  const path = join(DIR, name)
  await writeFile(path, text)
  return path
}
/** Un CSV de `count` contacts valides. @param {number} count */
const csvOf = (count) => ["email,first_name", ...Array.from({ length: count }, (_, i) => `c${i + 1}@exemple.ch,C${i + 1}`)].join("\n")

const SMALL = await file("petit.csv", csvOf(3))

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  { args: ["mail", "contacts", "import", SMALL], path: "/api/v1/mail/contacts/import", text: /^$/, json: json({ object: "import", imported: 3, created: 2, skipped: 0, rows: 3, chunks: 1 }), usage: ["mail", "contacts", "import"] },
  { args: ["mail", "contacts", "fields"], path: "/api/v1/mail/contacts/fields", text: /^entreprise\nville\n$/, json: json({ data: [{ key: "entreprise" }, { key: "ville" }] }), usage: ["mail", "contacts", "fields", "x"] },
  { args: ["mail", "lists", "remove", "li_1", "--yes"], path: "/api/v1/mail/lists/li_1", text: /^$/, json: json({ id: "li_1", deleted: true }), usage: ["mail", "lists", "remove", "--yes"] },
]

commandCases(CASES)

it("clé d'envoi : code 3, le remède demande une clé d'E-mails d'accès complet", async () => {
  await assertFullKeyRemedy([["contacts", "import", SMALL], ["contacts", "fields"], ["lists", "remove", "li_1", "--yes"]])
})

const IMPORT = "/api/v1/mail/contacts/import"

describe("mail contacts import", () => {
  it("CSV avec BOM, CRLF, guillemets, colonnes en propriétés, cellules vides omises ; --list devient list_id", async () => {
    const path = await file("bord.csv", '\uFEFFEmail,first_name,last_name,Entreprise,ville\r\nanne@exemple.ch,Anne,"Martin, née Dupont","Exemple ""SA""",\r\nbob@exemple.ch,,,,"Lau\nsanne"\r\n')
    const { server, env } = await mailSetup()
    const out = await runCli(["mail", "contacts", "import", path, "--list", "li_1"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(bodies(server, "POST", IMPORT), [
      {
        contacts: [
          { email: "anne@exemple.ch", first_name: "Anne", last_name: "Martin, née Dupont", properties: { Entreprise: 'Exemple "SA"' } },
          { email: "bob@exemple.ch", properties: { ville: "Lau\nsanne" } },
        ],
        list_id: "li_1",
      },
    ])
    assert.match(out.stderr, /2 contacts envoyés en 1 lot : 2 importés dont 1 nouveaux, 0 ignorés/)
  })

  it("1 201 contacts : trois appels de 500, 500 et 201, compteurs additionnés", async () => {
    const path = await file("grand.csv", csvOf(1201))
    const { server, env } = await mailSetup()
    const out = await runCli(["mail", "contacts", "import", path, "--json"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(bodies(server, "POST", IMPORT).map((b) => b.contacts.length), [500, 500, 201])
    assert.deepEqual(onlyJson(out.stdout), { ok: true, object: "import", imported: 1201, created: 1198, skipped: 0, rows: 1201, invalid: 0, chunks: 3 })
    assert.equal(bodies(server, "POST", IMPORT)[1].contacts[0].email, "c501@exemple.ch")
  })

  it("second lot refusé : arrêt, code 5, combien sont passés et d'où reprendre ; --from-row reprend là", async () => {
    const path = await file("echec.csv", csvOf(1201))
    let posts = 0
    const refusal = { status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Lot refusé." } }
    const { server, env } = await mailSetup({ override: (req) => (req.path === IMPORT && ++posts === 2 ? refusal : undefined) })
    const out = await runCli(["mail", "contacts", "import", path, "--json"], { env })
    assert.equal(out.code, 5)
    assert.match(onlyJson(out.stdout).error.remedy, /500 contacts importés avant l'échec\. Reprends avec --from-row 501 \(même commande\)\./)
    assert.equal(server.calls.length, 2, "rien après le lot refusé")
    const resumed = await runCli(["mail", "contacts", "import", path, "--from-row", "501"], { env })
    assert.equal(resumed.code, 0, resumed.stderr)
    assert.deepEqual(bodies(server, "POST", IMPORT).slice(2).map((b) => b.contacts.length), [500, 201])
    assert.equal(bodies(server, "POST", IMPORT)[2].contacts[0].email, "c501@exemple.ch")
  })

  it("contacts invalides : 2 avant tout envoi, avec leur ligne ; --skip-invalid les laisse de côté", async () => {
    const path = await file("invalides.csv", 'email,note\na@exemple.ch,x\n,"deux\nlignes"\npas-une-adresse,y\nb@exemple.ch,z,trop\nc@exemple.ch,w\n')
    const { server, env } = await mailSetup()
    const refused = await runCli(["mail", "contacts", "import", path], { env })
    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /3 contacts sans adresse lisible, rien n'a été envoyé :\ncontact 2 \(ligne 3\) : adresse e-mail absente\ncontact 3 \(ligne 5\) : adresse e-mail illisible : pas-une-adresse\ncontact 4 \(ligne 6\) : 3 colonnes, l'en-tête en a 2\n/)
    assert.equal(server.calls.length, 0)
    const skipped = await runCli(["mail", "contacts", "import", path, "--skip-invalid"], { env })
    assert.equal(skipped.code, 0, skipped.stderr)
    assert.match(skipped.stderr, /Laissé de côté : contact 2 \(ligne 3\)/)
    assert.deepEqual(bodies(server, "POST", IMPORT)[0].contacts.map((/** @type {{ email: string }} */ c) => c.email), ["a@exemple.ch", "c@exemple.ch"])
    assert.match(skipped.stderr, /, 3 laissés de côté\./)
  })

  it("--dry-run : compte sans appeler l'API ; code 1 si l'import refuserait le fichier", async () => {
    const { server, env } = await mailSetup()
    const big = await runCli(["mail", "contacts", "import", await file("essai.csv", csvOf(1201)), "--dry-run", "--json"], { env })
    assert.equal(big.code, 0, big.stderr)
    assert.deepEqual(onlyJson(big.stdout), { ok: true, dry_run: true, rows: 1201, valid: 1201, invalid: [], chunks: 3 })
    const bad = await runCli(["mail", "contacts", "import", await file("essai2.csv", "email\na@exemple.ch\nfaux\n"), "--dry-run"], { env })
    assert.equal(bad.code, 1)
    assert.match(bad.stderr, /contact 2 \(ligne 3\) : adresse e-mail illisible : faux\nEssai : 2 contacts lus, 1 valides, 1 invalides ; 1 envoi de 500 au plus\. Rien n'a été envoyé\./)
    assert.equal(server.calls.length, 0)
  })

  it("JSON au format de l'API ; un champ inconnu est un contact invalide ; fichier sans colonne email : 2", async () => {
    const { server, env } = await mailSetup()
    const good = await file("contacts.json", JSON.stringify([{ email: "a@exemple.ch", first_name: "A", properties: { ville: "Morges" } }]))
    assert.equal((await runCli(["mail", "contacts", "import", good], { env })).code, 0)
    assert.deepEqual(bodies(server, "POST", IMPORT)[0], { contacts: [{ email: "a@exemple.ch", first_name: "A", properties: { ville: "Morges" } }] })
    const extra = await runCli(["mail", "contacts", "import", await file("extra.json", '[{"email":"a@exemple.ch","phone":"1"}]')], { env })
    assert.equal(extra.code, 2)
    assert.match(extra.stderr, /contact 1 : champ inconnu : phone/)
    const header = await runCli(["mail", "contacts", "import", await file("sans.csv", "nom,ville\nA,B\n")], { env })
    assert.equal(header.code, 2)
    assert.match(header.stderr, /Colonne email absente de l'en-tête : nom, ville\./)
    assert.equal((await runCli(["mail", "contacts", "import", good, "--from-row", "5"], { env })).code, 2)
    assert.equal(server.calls.length, 1)
  })
})
