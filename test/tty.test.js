// Les questions posées dans un terminal, dans le processus : l'exécutable lancé par les autres tests n'a jamais de
// terminal. L'entrée standard se dit terminal et reçoit chaque réponse quand sa question s'écrit sur stderr.

import assert from "node:assert/strict"
import { PassThrough } from "node:stream"
import { describe, it } from "node:test"

import { Output } from "../src/output.js"
import { findCommand } from "../src/registry.js"
import { api, KEY } from "./helpers.js"

/**
 * Lance une commande comme dans un terminal ; `answers` répond aux questions, dans l'ordre.
 * @param {string[]} argv
 * @param {{ api: string, answers: string[] }} options
 */
async function inTerminal(argv, options) {
  const answers = [...options.answers]
  const stdin = Object.assign(new PassThrough(), { isTTY: true })
  let stdout = ""
  let stderr = ""
  const output = new Output({
    json: false,
    stdout: { write: (text) => (stdout += text) },
    stderr: {
      write: (text) => {
        stderr += text
        // Une question finit sans saut de ligne : sa réponse part alors.
        if (!text.endsWith("\n") && answers.length) setImmediate(() => stdin.write(`${answers.shift()}\n`))
        return true
      },
    },
    env: {},
  })
  const { command, rest } = findCommand(argv)
  const env = { BASALTE_TOKEN: KEY, BASALTE_API: options.api, NO_COLOR: "1" }
  try {
    const code = await command.run({ env, cwd: process.cwd(), stdin, output }, command.parse(rest))
    return { code, stdout, stderr }
  } catch (error) {
    return { code: output.error(error), stdout, stderr }
  }
}

describe("deployments rollback dans un terminal", () => {
  /** Le corps du dernier retour arrière. @param {Awaited<ReturnType<typeof api>>} server */
  const rolledTo = (server) => JSON.parse(String(server.calls.filter((call) => call.path === "/rollback").at(-1)?.body))

  it("sans --to : les versions hors ligne, numérotées ; le numéro choisi part dans `deployment`", async () => {
    const server = await api()
    const out = await inTerminal(["deployments", "rollback", "--project", "site"], { api: server.api, answers: ["2", "o"] })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, / {3}1 {2}dpl_0 +1970-01-01 01:00 +ready/)
    assert.match(out.stderr, / {3}2 {2}dpl_00 /)
    assert.doesNotMatch(out.stderr, /dpl_1 /, "la version en ligne n'est pas proposée")
    assert.match(out.stderr, /Remettre en production dpl_00 \? \[o\/N\]/)
    assert.deepEqual(rolledTo(server), { deployment: "dpl_00" })
  })

  it("Entrée garde la précédente ; un choix inconnu ne change rien ; --to ne pose pas la question", async () => {
    const server = await api()
    assert.equal((await inTerminal(["deployments", "rollback", "--project", "site"], { api: server.api, answers: ["", "o"] })).code, 0)
    assert.deepEqual(rolledTo(server), {})
    const unknown = await inTerminal(["deployments", "rollback", "--project", "site"], { api: server.api, answers: ["9"] })
    assert.equal(unknown.code, 2)
    assert.match(unknown.stderr, /Choix inconnu : 9\. Rien n'a changé\./)
    const reads = server.calls.filter((call) => call.path === "/rollback-targets").length
    await inTerminal(["deployments", "rollback", "--project", "site", "--to", "dpl_0"], { api: server.api, answers: ["o"] })
    assert.equal(server.calls.filter((call) => call.path === "/rollback-targets").length, reads)
    assert.deepEqual(rolledTo(server), { deployment: "dpl_0" })
  })
})

describe("projects delete dans un terminal", () => {
  it("le slug recopié supprime ; un autre slug ne change rien", async () => {
    const server = await api()
    const refused = await inTerminal(["projects", "delete", "--project", "site"], { api: server.api, answers: ["sit"] })
    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /Tape le slug du projet pour confirmer \(site\) : /)
    assert.match(refused.stderr, /Slug différent : rien n'a changé\./)
    assert.equal(server.calls.filter((call) => call.method === "DELETE").length, 0)
    const done = await inTerminal(["projects", "delete", "--project", "site"], { api: server.api, answers: ["site"] })
    assert.equal(done.code, 0, done.stderr)
    assert.match(done.stderr, /Projet site supprimé\./)
    assert.equal(server.calls.find((call) => call.method === "DELETE")?.query.get("confirm"), "site")
  })
})

describe("analytics sites remove dans un terminal", () => {
  it("le domaine recopié supprime ; un autre domaine ne change rien", async () => {
    const server = await api()
    const refused = await inTerminal(["analytics", "sites", "remove", "site_1"], { api: server.api, answers: ["boulangerie.com"] })
    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /Supprimer Boulangerie \(boulangerie\.ch\) : ses statistiques partent avec lui\./)
    assert.match(refused.stderr, /Tape le domaine du site pour confirmer \(boulangerie\.ch\) : /)
    assert.match(refused.stderr, /Domaine différent : rien n'a changé\./)
    assert.equal(server.calls.filter((call) => call.method === "DELETE").length, 0)
    const done = await inTerminal(["analytics", "sites", "remove", "site_1"], { api: server.api, answers: ["boulangerie.ch"] })
    assert.equal(done.code, 0, done.stderr)
    assert.equal(server.calls.find((call) => call.method === "DELETE")?.query.get("confirm"), "boulangerie.ch")
  })
})
