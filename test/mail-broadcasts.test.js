// Brouillons et essai d'une campagne d'E-mails (0.10.0), sur l'exécutable, contre la fausse API : texte et --json,
// corps envoyé, destinataire de l'essai, 403 d'une clé d'envoi.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { assertFullKeyRemedy, bodies, commandCases, mailSetup, runCli } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  { args: ["mail", "broadcasts", "update", "bc_1", "--subject", "Décembre"], path: "/api/v1/mail/broadcasts/bc_1", text: /^$/, json: json({ id: "bc_1", subject: "Décembre" }), usage: ["mail", "broadcasts", "update", "bc_1"] },
  { args: ["mail", "broadcasts", "remove", "bc_1", "--yes"], path: "/api/v1/mail/broadcasts/bc_1", text: /^$/, json: json({ id: "bc_1", deleted: true }), usage: ["mail", "broadcasts", "remove", "--yes"] },
  { args: ["mail", "broadcasts", "duplicate", "bc_1"], path: "/api/v1/mail/broadcasts/bc_1/duplicate", text: /^bc_2\n$/, json: json({ id: "bc_2", status: "draft" }), usage: ["mail", "broadcasts", "duplicate"] },
  { args: ["mail", "broadcasts", "test", "bc_1", "--to", "moi@exemple.ch"], path: "/api/v1/mail/broadcasts/bc_1/test", text: /^$/, json: json({ id: "bc_1", sent: 1 }), usage: ["mail", "broadcasts", "test", "bc_1", "--to", "a@x.ch,b@x.ch"] },
]

commandCases(CASES)

it("clé d'envoi : code 3, le remède demande une clé d'E-mails d'accès complet", async () => {
  await assertFullKeyRemedy([["broadcasts", "update", "bc_1", "--name", "x"], ["broadcasts", "remove", "bc_1", "--yes"], ["broadcasts", "duplicate", "bc_1"], ["broadcasts", "test", "bc_1"]])
})

describe("mail broadcasts : brouillon et essai", () => {
  it("update n'envoie que les options données, sans modèle ; test sans --to va à l'auteur de la clé", async () => {
    const { server, env } = await mailSetup()
    await runCli(["mail", "broadcasts", "update", "bc_1", "--subject", "S", "--list-id", "li_2"], { env })
    assert.deepEqual(bodies(server, "PATCH", "/api/v1/mail/broadcasts/bc_1"), [{ subject: "S", list_id: "li_2" }])
    assert.equal((await runCli(["mail", "broadcasts", "update", "bc_1", "--template-id", "tp_1"], { env })).code, 2)
    const self = await runCli(["mail", "broadcasts", "test", "bc_1"], { env })
    assert.equal(self.code, 0, self.stderr)
    assert.match(self.stderr, /E-mail d'essai de bc_1 envoyé à l'auteur de la clé/)
    const other = await runCli(["mail", "broadcasts", "test", "bc_1", "--to", "moi@exemple.ch"], { env })
    assert.match(other.stderr, /envoyé à moi@exemple\.ch\./)
    assert.deepEqual(bodies(server, "POST", "/api/v1/mail/broadcasts/bc_1/test"), [{}, { to: "moi@exemple.ch" }])
  })
})
