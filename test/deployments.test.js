// Les gestes sur un déploiement ajoutés en 0.9.0, sur l'exécutable, contre la fausse API : versions de retour,
// annulation, redéploiement (et son --wait), suppression confirmée, 403 d'une clé de dépôt, 404.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { api, cleanEnv, commandCases, KEY, onlyJson, runCli } from "./helpers.js"

const PROJECT = ["--project", "site"]

commandCases([
  { args: ["deployments", "rollback-targets", ...PROJECT], path: "/rollback-targets", text: /^dpl_1 +1970-01-01 01:00 +ready +en ligne +main +https:\/\/site\.hgdc\.cloud\ndpl_0 +1970-01-01 01:00 +ready +main/, json: (/** @type {any} */ r) => assert.equal(r.data.length, 3), usage: ["deployments", "rollback-targets", "x", ...PROJECT] },
  { args: ["deployments", "cancel", "dpl_1", ...PROJECT], path: "/deployments/dpl_1/cancel", text: /^$/, json: (/** @type {any} */ r) => assert.equal(r.status, "canceled"), usage: ["deployments", "cancel", ...PROJECT] },
  { args: ["deployments", "redeploy", "dpl_1", ...PROJECT], path: "/deployments/dpl_1/redeploy", text: /^https:\/\/site-2\.hgdc\.cloud\n$/, json: (/** @type {any} */ r) => assert.equal(r.deployment.id, "dpl_2"), usage: ["deployments", "redeploy", ...PROJECT] },
  { args: ["deployments", "delete", "dpl_old", "--yes", ...PROJECT], path: "/deployments/dpl_old", text: /^$/, json: (/** @type {any} */ r) => assert.deepEqual(r, { ok: true, id: "dpl_old", deleted: true }), usage: ["deployments", "delete", "--yes", ...PROJECT] },
])

/** Une fausse API et l'environnement qui y mène. @param {Parameters<typeof api>[0]} [options] */
async function setup(options) {
  const server = await api(options)
  return { server, env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api, BASALTE_PROJECT: "site" }) }
}

/** Le nouveau déploiement `dpl_2` passe par `statuses`, un état par lecture, le dernier gardé. @param {string[]} statuses */
const rebuilt = (statuses) => {
  let read = 0
  return setup({
    override: (req) => {
      if (req.path !== "/deployments/dpl_2") return undefined
      const status = statuses[Math.min(read++, statuses.length - 1)] ?? "ready"
      return { json: { id: "dpl_2", url: "https://site-2.hgdc.cloud", target: "preview", status, done: ["ready", "error", "canceled"].includes(status), createdAt: 1, readyAt: null, errorMessage: status === "error" ? "Build raté" : null } }
    },
  })
}

describe("deployments redeploy", () => {
  it("dit l'identifiant du nouveau déploiement sur stderr, son adresse sur stdout", async () => {
    const { env } = await setup()
    const out = await runCli(["deployments", "redeploy", "dpl_1"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "https://site-2.hgdc.cloud\n")
    assert.match(out.stderr, /Déploiement dpl_2 créé\./)
  })

  it("--wait : suit le nouveau déploiement jusqu'à prêt (0) ou en échec (1) ; au délai, 1", async () => {
    const ready = await rebuilt(["building", "ready"])
    const ok = await runCli(["deployments", "redeploy", "dpl_1", "--wait", "--interval", "0.01"], { env: ready.env })
    assert.equal(ok.code, 0, ok.stderr)
    assert.match(ok.stderr, /dpl_2 : queued\ndpl_2 : building/)
    assert.match(ok.stdout, /^état +ready$/m)
    const failed = await rebuilt(["error"])
    assert.equal((await runCli(["deployments", "redeploy", "dpl_1", "--wait", "--interval", "0.01"], { env: failed.env })).code, 1)
    const stuck = await rebuilt(["building"])
    const late = await runCli(["deployments", "redeploy", "dpl_1", "--wait", "--interval", "0.02", "--timeout", "0.1", "--json"], { env: stuck.env })
    assert.equal(late.code, 1)
    assert.equal(onlyJson(late.stdout).error.code, "wait_timeout")
  })

  it("un projet relié à GitHub : le build part dans Actions, rien à attendre", async () => {
    const { env } = await setup()
    const out = await runCli(["deployments", "redeploy", "dpl_git", "--wait"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stderr, /Build lancé dans GitHub Actions/)
    assert.deepEqual(onlyJson((await runCli(["deployments", "redeploy", "dpl_git", "--json"], { env })).stdout), { ok: true, kind: "dispatched", deployment: null })
  })
})

describe("deployments : refus et confirmation", () => {
  it("403 : cancel et redeploy demandent une clé « Déployer » ou d'accès complet, delete une clé d'accès complet", async () => {
    const forbidden = { status: 403, json: { title: "Refusé", status: 403, detail: "Cette clé ne peut pas faire ce geste." } }
    const { env } = await setup({ override: (req) => (req.method !== "GET" ? forbidden : undefined) })
    for (const [args, remedy] of /** @type {[string[], RegExp][]} */ ([
      [["cancel", "dpl_1"], /clé « Déployer » ou d'accès complet/],
      [["redeploy", "dpl_1"], /clé « Déployer » ou d'accès complet/],
      [["delete", "dpl_old", "--yes"], /clé d'accès complet : `basalte login` puis choisis « Accès complet »/],
    ])) {
      const out = await runCli(["deployments", ...args, "--json"], { env })
      assert.equal(out.code, 3, args.join(" "))
      assert.match(onlyJson(out.stdout).error.remedy, remedy)
    }
  })

  it("déploiement inconnu : 4", async () => {
    const { env } = await setup()
    for (const args of [["cancel", "dpl_x"], ["redeploy", "dpl_x"], ["delete", "dpl_x", "--yes"]])
      assert.equal((await runCli(["deployments", ...args], { env })).code, 4, args.join(" "))
  })

  it("delete sans --yes hors terminal : 2, aucun DELETE ; rollback hors terminal ne lit pas les versions", async () => {
    const { server, env } = await setup()
    const out = await runCli(["deployments", "delete", "dpl_old", "--json"], { env })
    assert.equal(out.code, 2)
    assert.match(onlyJson(out.stdout).error.message, /Supprimer le déploiement dpl_old \? Son adresse ne répondra plus\./)
    assert.equal((await runCli(["deployments", "rollback"], { env })).code, 2)
    assert.equal(server.calls.length, 0)
  })
})
