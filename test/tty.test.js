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
