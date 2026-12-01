// Statistiques : sites, tableau de bord, temps réel, export CSV, contre la fausse API (`fake-org.js`).
import assert from "node:assert/strict"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"

import { CSV, SNIPPET } from "./fake-org.js"
import { api, cleanEnv, commandCases, KEY, onlyJson, runCli } from "./helpers.js"

const SITES = "/api/v1/analytics/sites"

commandCases([
  {
    args: ["analytics", "sites", "list"],
    path: SITES,
    text: /^site_1 +boulangerie\.ch +Boulangerie +prêt +2026-11-30 10:00$/m,
    json: (r) => assert.equal(r.data[0].public_id, "pub_1"),
    usage: ["analytics", "sites", "list", "--limit"],
  },
  {
    args: ["analytics", "sites", "get", "site_1"],
    path: `${SITES}/site_1`,
    text: /Domaine +: boulangerie\.ch\nAutres domaines +: www\.boulangerie\.ch\nMoteur +: prêt[\s\S]*Conservation +: 25 mois[\s\S]*Dernière visite +: 2026-11-30 10:00/,
    json: (r) => assert.equal(r.snippet, SNIPPET),
    usage: ["analytics", "sites", "get"],
  },
  {
    args: ["analytics", "sites", "add", "fromagerie.ch", "--name", "Fromages"],
    path: SITES,
    text: /^site_2\n$/,
    json: (r) => assert.deepEqual([r.id, r.domain, r.engine], ["site_2", "fromagerie.ch", "pending"]),
    usage: ["analytics", "sites", "add"],
  },
  {
    args: ["analytics", "sites", "update", "site_1", "--retention-months", "13", "--respect-privacy-signals", "--clear-aliases"],
    path: `${SITES}/site_1`,
    text: /^$/,
    json: (r) => assert.deepEqual([r.retention_months, r.ignore_privacy_signals, r.aliases], [13, false, []]),
    usage: ["analytics", "sites", "update", "site_1"],
  },
  {
    args: ["analytics", "sites", "retry", "site_1"],
    path: `${SITES}/site_1/retry`,
    text: /^$/,
    json: (r) => assert.equal(r.engine, "pending"),
    usage: ["analytics", "sites", "retry"],
  },
  {
    args: ["analytics", "sites", "snippet", "site_1"],
    path: `${SITES}/site_1/snippet`,
    text: new RegExp(`^${SNIPPET.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\n$`),
    json: (r) => assert.equal(r.public_id, "pub_1"),
    usage: ["analytics", "sites", "snippet"],
  },
  {
    args: ["analytics", "sites", "remove", "site_1", "--confirm", "boulangerie.ch", "--yes"],
    path: `${SITES}/site_1`,
    text: /^$/,
    json: (r) => assert.deepEqual(r, { ok: true, id: "site_1", deleted: true }),
    usage: ["analytics", "sites", "remove", "site_1", "--confirm", "boulangerie.ch"],
  },
  {
    args: ["analytics", "report", "site_1"],
    path: `${SITES}/site_1/report`,
    text: /^Boulangerie \(boulangerie\.ch\) : 30 derniers jours, du 2026-11-01 au 2026-11-30$/m,
    json: (r) => assert.equal(r.summary.visitors, 1250),
    usage: ["analytics", "report", "site_1", "--period", "semaine"],
  },
  {
    args: ["analytics", "realtime", "site_1"],
    path: `${SITES}/site_1/realtime`,
    text: /^3 visiteurs en ce moment \(10:00:00\)$/m,
    json: (r) => assert.deepEqual(r, { ok: true, active: 3, at: "2026-11-30T09:00:00.000Z" }),
    usage: ["analytics", "realtime", "site_1", "--interval", "5"],
  },
])

/** Une fausse API et l'environnement qui y mène, la clé dans BASALTE_ANALYTICS_TOKEN. @param {Parameters<typeof api>[0]} [options] */
async function analyticsSetup(options) {
  const server = await api(options)
  return { server, env: await cleanEnv({ BASALTE_ANALYTICS_TOKEN: KEY, BASALTE_TOKEN: "hgdc_host_autre", BASALTE_API: server.api }) }
}

describe("analytics report", () => {
  it("résumé, classements alignés, nombres groupés ; la vue part sous les noms de l'API", async () => {
    const { server, env } = await analyticsSetup()
    const out = await runCli(["analytics", "report", "site_1", "--period", "7j", "--page", "/contact", "--country", "CH", "--top", "1"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.match(out.stdout, /^Visiteurs +1'250$/m)
    assert.match(out.stdout, /^Pages vues +4'321$/m)
    assert.match(out.stdout, /^Rebond  +42\.0 %$/m)
    assert.match(out.stdout, /^Durée de visite +1 min 05 s$/m)
    assert.match(out.stdout, /^Visiteurs en ce moment  3$/m)
    assert.match(out.stdout, /^Pages  Visiteurs  Part\n\/ +800 +64\.0 %$/m)
    assert.doesNotMatch(out.stdout, /\/contact/, "--top 1 garde une ligne")
    assert.match(out.stdout, /^Sources +Visiteurs +Part\nAccès direct +700 +56\.0 %$/m)
    assert.doesNotMatch(out.stdout, /Précédente/)
    const query = Object.fromEntries(server.calls[0]?.query ?? [])
    assert.deepEqual(query, { periode: "7j", page: "/contact", pays: "CH" })
  })

  it("--compare : la période précédente et l'écart de chaque métrique", async () => {
    const { server, env } = await analyticsSetup()
    const out = await runCli(["analytics", "report", "site_1", "--compare"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.equal(server.calls[0]?.query.get("comparer"), "true")
    assert.match(out.stdout, /^ +Période +Précédente +Écart$/m)
    assert.match(out.stdout, /^Visiteurs +1'250 +1'000 +\+25 %$/m)
    assert.match(out.stdout, /^Visites +1'500 +1'500 +=$/m)
    assert.match(out.stdout, /^Pages vues +4'321 +0 +nouveau$/m)
    assert.match(out.stdout, /^Rebond +42\.0 % +50\.0 % +-16 %$/m)
    const json = onlyJson((await runCli(["analytics", "report", "site_1", "--compare", "--json"], { env })).stdout)
    assert.equal(json.deltas.visitors.percent, 25)
  })

  it("période libre incomplète ou date mal écrite : 2, sans appel", async () => {
    const { server, env } = await analyticsSetup()
    for (const args of [["--from", "2026-11-01"], ["--from", "1.11.2026", "--to", "2026-11-30"], ["--top", "0"]])
      assert.equal((await runCli(["analytics", "report", "site_1", ...args], { env })).code, 2, args.join(" "))
    assert.equal(server.calls.length, 0)
  })
})

describe("analytics export", () => {
  it("le CSV sur stdout, octet pour octet, rien d'autre", async () => {
    const { server, env } = await analyticsSetup()
    const out = await runCli(["analytics", "export", "site_1", "--period", "12m"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(out.bytes, CSV)
    assert.equal(server.calls[0]?.query.get("periode"), "12m")
  })

  it("-o : dans le fichier, jamais par-dessus un fichier existant sans --force ; --json sans -o : 2", async () => {
    const { server, env } = await analyticsSetup()
    const cwd = await mkdtemp(join(tmpdir(), "basalte-export-"))
    const saved = await runCli(["analytics", "export", "site_1", "-o", "visites.csv", "--json"], { env, cwd })
    assert.equal(saved.code, 0, saved.stderr)
    assert.deepEqual(await readFile(join(cwd, "visites.csv")), CSV)
    assert.equal(onlyJson(saved.stdout).size, CSV.length)
    await writeFile(join(cwd, "garde.csv"), "à garder")
    const calls = server.calls.length
    const kept = await runCli(["analytics", "export", "site_1", "-o", "garde.csv"], { env, cwd })
    assert.equal(kept.code, 2)
    assert.match(kept.stderr, /garde\.csv existe déjà : rien n'est remplacé\.\n.*--force/)
    assert.equal(server.calls.length, calls, "aucun appel avant le refus")
    assert.equal(await readFile(join(cwd, "garde.csv"), "utf8"), "à garder")
    assert.equal((await runCli(["analytics", "export", "site_1", "-o", "garde.csv", "--force"], { env, cwd })).code, 0)
    assert.deepEqual(await readFile(join(cwd, "garde.csv")), CSV)
    assert.equal((await runCli(["analytics", "export", "site_1", "--json"], { env })).code, 2)
  })
})

describe("clés et refus de Statistiques", () => {
  it("BASALTE_ANALYTICS_TOKEN passe avant BASALTE_TOKEN", async () => {
    const { server, env } = await analyticsSetup()
    assert.equal((await runCli(["analytics", "sites", "list"], { env })).code, 0)
    assert.equal(server.calls[0]?.auth, `Bearer ${KEY}`)
  })

  it("clé « Lecture » qui écrit : 403, code 3, le remède demande « Lecture et écriture »", async () => {
    const forbidden = { status: 403, json: { type: "https://hgdc.ch/problems/forbidden", title: "Refusé", status: 403, detail: "Cette clé ne fait pas ce geste." } }
    const { env } = await analyticsSetup({ override: () => forbidden })
    for (const args of [["sites", "add", "x.ch"], ["sites", "retry", "site_1"], ["sites", "update", "site_1", "--name", "X"]]) {
      const out = await runCli(["analytics", ...args, "--json"], { env })
      assert.equal(out.code, 3, args.join(" "))
      assert.match(onlyJson(out.stdout).error.remedy, /clé de Statistiques « Lecture et écriture » .*BASALTE_ANALYTICS_TOKEN/)
    }
  })

  it("site inconnu : 4 ; suppression sans --yes hors terminal : 2, aucun DELETE ; domaine faux : 5", async () => {
    const { server, env } = await analyticsSetup()
    assert.equal((await runCli(["analytics", "sites", "get", "site_9"], { env })).code, 4)
    const unconfirmed = await runCli(["analytics", "sites", "remove", "site_1", "--json"], { env })
    assert.equal(unconfirmed.code, 2)
    assert.match(onlyJson(unconfirmed.stdout).error.message, /donne --yes et --confirm <domaine du site>/)
    assert.equal(server.calls.filter((call) => call.method === "DELETE").length, 0)
    const wrong = await runCli(["analytics", "sites", "remove", "site_1", "--confirm", "x.ch", "--yes"], { env })
    assert.equal(wrong.code, 5)
    assert.match(wrong.stderr, /confirm : Saisis le domaine exact pour confirmer\./)
  })

  it("realtime --watch hors terminal : 2, sans appel", async () => {
    const { server, env } = await analyticsSetup()
    assert.equal((await runCli(["analytics", "realtime", "site_1", "--watch"], { env })).code, 2)
    assert.equal(server.calls.length, 0)
  })
})
