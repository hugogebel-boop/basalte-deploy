// Documentation : docs, synchronisation et son attente, publications, retours, mise en route, contre la fausse API.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { PUBLICATION } from "./fake-org.js"
import { api, bodies, cleanEnv, commandCases, KEY, onlyJson, runCli } from "./helpers.js"

const DOCS = "/api/v1/docs/projects"

commandCases([
  {
    args: ["docs", "projects", "list"],
    path: DOCS,
    text: /^doc_1 +Aide +https:\/\/aide\.acme\.ch +publiée le 2026-11-30 10:00, 42 pages$/m,
    json: (r) => assert.equal(r.data[0].site_url, "https://aide.acme.ch"),
    usage: ["docs", "projects", "list", "--cursor"],
  },
  {
    args: ["docs", "projects", "get", "doc_1"],
    path: `${DOCS}/doc_1`,
    text: /Dépôt +: acme\/aide\nLiée à Déploiements +: non\nDernière publication +: publiée le 2026-11-30 10:00, 42 pages\nMise en route +: faites : identify, configure/,
    json: (r) => assert.equal(r.syncing, false),
    usage: ["docs", "projects", "get"],
  },
  {
    args: ["docs", "projects", "create", "--name", "Guide", "--site-url", "https://guide.acme.ch"],
    path: DOCS,
    text: /^doc_2\n$/,
    json: (r) => assert.deepEqual([r.id, r.name, r.site_url], ["doc_2", "Guide", "https://guide.acme.ch"]),
    usage: ["docs", "projects", "create", "--name", "Guide"],
  },
  {
    args: ["docs", "projects", "update", "doc_1", "--name", "Aide en ligne", "--core-project-id", "", "--extra-origin", "https://acme.ch"],
    path: `${DOCS}/doc_1`,
    text: /^$/,
    json: (r) => assert.deepEqual([r.name, r.core_project_id, r.extra_origins], ["Aide en ligne", null, ["https://acme.ch"]]),
    usage: ["docs", "projects", "update", "doc_1"],
  },
  {
    args: ["docs", "projects", "remove", "doc_1", "--confirm", "Aide", "--yes"],
    path: `${DOCS}/doc_1`,
    text: /^$/,
    json: (r) => assert.deepEqual(r, { ok: true, id: "doc_1", deleted: true }),
    usage: ["docs", "projects", "remove", "doc_1"],
  },
  {
    args: ["docs", "sync", "doc_1"],
    path: `${DOCS}/doc_1/sync`,
    text: /^pub_2\n$/,
    json: (r) => assert.deepEqual(r, { ok: true, id: "pub_2", status: "running" }),
    usage: ["docs", "sync", "doc_1", "--wait", "--interval", "0"],
  },
  {
    args: ["docs", "publications", "doc_1"],
    path: `${DOCS}/doc_1/publications`,
    text: /^pub_1 +2026-11-29 10:00 +à la main +publiée +42 pages$/m,
    json: (r) => assert.equal(r.data[1].chunks_added, 10),
    usage: ["docs", "publications"],
  },
  {
    args: ["docs", "feedback", "doc_1"],
    path: `${DOCS}/doc_1/feedback`,
    text: /^2026-11-30 09:00 +\/demarrer +pas utile +Il manque un exemple\.$/m,
    json: (r) => assert.equal(r.data[0].helpful, false),
    usage: ["docs", "feedback", "doc_1", "--summary", "--limit", "5"],
  },
  {
    args: ["docs", "feedback", "doc_1", "--summary"],
    path: `${DOCS}/doc_1/feedback/summary`,
    text: /^10 avis, 7 utiles \(70 % utiles\)\.\n\nPage +Utile +Pas utile +Dernier\nDémarrer +3 +2 +[\s\S]*Code signalé faux :\n.*\/api : La commande a changé\./,
    json: (r) => assert.equal(r.codeReports[0].code, "npx basalte"),
    usage: ["docs", "feedback", "--summary"],
  },
  {
    args: ["docs", "onboarding", "step", "doc_1", "--step", "content"],
    path: `${DOCS}/doc_1/onboarding/steps`,
    text: /^$/,
    json: (r) => assert.deepEqual(r.onboarding.done, ["identify", "configure", "content"]),
    usage: ["docs", "onboarding", "step", "doc_1", "--step", "fin"],
  },
  {
    args: ["docs", "onboarding", "finish", "doc_1"],
    path: `${DOCS}/doc_1/onboarding/finish`,
    text: /^$/,
    json: (r) => assert.equal(r.onboarding.completed_at, "2026-11-30T10:00:00.000Z"),
    usage: ["docs", "onboarding", "finish"],
  },
])

/**
 * Une fausse API dont la liste des publications rend tour à tour les états de `states` pour `pub_2`, le dernier ensuite.
 * @param {Array<"running" | "ok" | "error">} states
 */
async function syncSetup(states) {
  let round = 0
  const server = await api({
    override: (req) => {
      if (req.path !== `${DOCS}/doc_1/publications`) return undefined
      const status = states[Math.min(round++, states.length - 1)]
      const message = status === "error" ? "Le site ne répond pas (502)." : null
      return { json: { data: [{ ...PUBLICATION, id: "pub_2", status, message }], has_more: false, next_cursor: null } }
    },
  })
  return { server, env: await cleanEnv({ BASALTE_DOCS_TOKEN: KEY, BASALTE_API: server.api }) }
}

describe("docs sync --wait", () => {
  it("relit la publication jusqu'à « publiée » : code 0, son identifiant, l'état sur stderr", async () => {
    const { server, env } = await syncSetup(["running", "ok"])
    const out = await runCli(["docs", "sync", "doc_1", "--wait", "--interval", "0.05"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(out.stdout, "pub_2\n")
    assert.match(out.stderr, /Publication pub_2 : en cours\n[\s\S]*Doc publiée : 42 pages\./)
    assert.equal(server.calls.filter((call) => call.path.endsWith("/publications")).length, 2)
  })

  it("en échec : code 1 et le message de la publication", async () => {
    const { env } = await syncSetup(["error"])
    const out = await runCli(["docs", "sync", "doc_1", "--wait", "--interval", "0.05", "--json"], { env })
    assert.equal(out.code, 1)
    const error = onlyJson(out.stdout).error
    assert.equal(error.code, "sync_failed")
    assert.match(error.message, /Publication pub_2 en échec : Le site ne répond pas \(502\)\./)
  })

  it("toujours en cours au délai : code 1, wait_timeout", async () => {
    const { env } = await syncSetup(["running"])
    const out = await runCli(["docs", "sync", "doc_1", "--wait", "--interval", "0.05", "--timeout", "0.2", "--json"], { env })
    assert.equal(out.code, 1)
    assert.equal(onlyJson(out.stdout).error.code, "wait_timeout")
  })

  it("une relecture déjà en cours (429) : code 6 tout de suite, sans nouvel essai", async () => {
    const busy = { status: 429, json: { type: "https://hgdc.ch/problems/rate_limited", title: "Trop de demandes", status: 429, detail: "Une relecture est déjà en cours." }, headers: { "retry-after": "1" } }
    const server = await api({ override: (req) => (req.path.endsWith("/sync") ? busy : undefined) })
    const out = await runCli(["docs", "sync", "doc_1"], { env: await cleanEnv({ BASALTE_DOCS_TOKEN: KEY, BASALTE_API: server.api }) })
    assert.equal(out.code, 6)
    assert.match(out.stderr, /Une relecture est déjà en cours\./)
    assert.equal(server.calls.length, 1)
  })
})

describe("refus de Documentation", () => {
  it("clé « Lecture » qui écrit : 403, code 3, le remède nomme les accès de Documentation", async () => {
    const forbidden = { status: 403, json: { type: "https://hgdc.ch/problems/forbidden", title: "Refusé", status: 403, detail: "Cette clé ne fait pas ce geste." } }
    const server = await api({ override: () => forbidden })
    const env = await cleanEnv({ BASALTE_DOCS_TOKEN: KEY, BASALTE_API: server.api })
    for (const args of [["sync", "doc_1"], ["projects", "create", "--name", "A", "--site-url", "https://a.ch"], ["onboarding", "finish", "doc_1"]]) {
      const out = await runCli(["docs", ...args, "--json"], { env })
      assert.equal(out.code, 3, args.join(" "))
      assert.match(onlyJson(out.stdout).error.remedy, /Documentation « Lecture et écriture » \(« Synchroniser » suffit .*BASALTE_DOCS_TOKEN/)
    }
  })

  it("doc inconnue : 4 ; nom faux à la suppression : 5, le message du serveur ; corps de PATCH aux noms de l'API", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_DOCS_TOKEN: KEY, BASALTE_API: server.api })
    assert.equal((await runCli(["docs", "projects", "get", "doc_9"], { env })).code, 4)
    const wrong = await runCli(["docs", "projects", "remove", "doc_1", "--confirm", "x", "--yes"], { env })
    assert.equal(wrong.code, 5)
    assert.match(wrong.stderr, /confirm : Le nom saisi ne correspond pas\./)
    assert.equal((await runCli(["docs", "projects", "update", "doc_1", "--clear-extra-origins", "--site-url", "https://b.ch"], { env })).code, 0)
    assert.deepEqual(bodies(server, "PATCH", `${DOCS}/doc_1`), [{ site_url: "https://b.ch", extra_origins: [] }])
  })
})
