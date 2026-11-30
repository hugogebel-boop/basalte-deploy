import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, it } from "node:test"

import { ApiError, backoff, backoffCap, createClient } from "../src/api.js"
import { buildEnv, projectJson, runBuild } from "../src/build.js"
import { deploy, pool, uploadMissing } from "../src/deploy.js"
import { contentOf, manifest, outputFiles, sha1 } from "../src/files.js"
import { follow } from "../src/logs.js"
import { metaOf } from "../src/meta.js"
import { outputLines, tokenOf } from "../src/token.js"
import { fakeApi } from "./fake-api.js"

const noSleep = async () => {}

/** Projet de test : un `.vercel/output` statique, et une fonction qui désigne un fichier hors du dossier. */
async function sampleProject() {
  const root = await mkdtemp(join(tmpdir(), "basalte-deploy-"))
  await mkdir(join(root, ".vercel/output/static"), { recursive: true })
  await mkdir(join(root, ".vercel/output/functions/api.func"), { recursive: true })
  await mkdir(join(root, "node_modules/lib"), { recursive: true })
  await writeFile(join(root, ".vercel/output/config.json"), JSON.stringify({ version: 3 }))
  await writeFile(join(root, ".vercel/output/static/index.html"), "<h1>Bonjour</h1>")
  await writeFile(join(root, ".vercel/output/static/copie.html"), "<h1>Bonjour</h1>")
  await writeFile(
    join(root, ".vercel/output/functions/api.func/.vc-config.json"),
    JSON.stringify({ runtime: "nodejs24.x", handler: "index.js", filePathMap: { "node_modules/lib/x.js": "node_modules/lib/x.js" } }),
  )
  await writeFile(join(root, "node_modules/lib/x.js"), "module.exports = 1")
  return root
}

/** Un « build » qui ne fait qu'écrire des lignes : le vrai `vercel build` est essayé à part (README, essai réel). */
const fakeBuild = (/** @type {number} */ code, /** @type {string[]} */ seenEnv = []) =>
  /** @type {typeof runBuild} */ (
    async (options) => {
      seenEnv.push(...Object.keys(options.env))
      options.onLine("Building…")
      options.onLine("secret-value printed by a careless script")
      return code
    }
  )

const servers = /** @type {Array<{ close: () => Promise<unknown> }>} */ ([])
after(async () => {
  for (const server of servers) await server.close()
})

describe("fichiers", () => {
  it("prend tout .vercel/output et les fichiers du filePathMap", async () => {
    const root = await sampleProject()
    assert.deepEqual(await outputFiles(root), [
      ".vercel/output/config.json",
      ".vercel/output/functions/api.func/.vc-config.json",
      ".vercel/output/static/copie.html",
      ".vercel/output/static/index.html",
      "node_modules/lib/x.js",
    ])
  })

  it("refuse un filePathMap qui sort du projet", async () => {
    const root = await sampleProject()
    await writeFile(
      join(root, ".vercel/output/functions/api.func/.vc-config.json"),
      JSON.stringify({ filePathMap: { x: "../../etc/passwd" } }),
    )
    await assert.rejects(outputFiles(root), /hors du projet/)
  })

  it("dit clairement qu'il n'y a pas de build", async () => {
    const root = await mkdtemp(join(tmpdir(), "basalte-deploy-"))
    await assert.rejects(outputFiles(root), /Pas de dossier \.vercel\/output/)
  })

  it("envoie un dossier .func relié comme un lien (mode 120000, la cible pour contenu)", async (t) => {
    const root = await sampleProject()
    const link = join(root, ".vercel/output/functions/autre.func")
    try {
      await symlink("api.func", link, "dir")
    } catch {
      return t.skip("liens symboliques refusés sur ce poste")
    }
    const files = await outputFiles(root)
    assert.ok(files.includes(".vercel/output/functions/autre.func"))
    assert.ok(!files.some((f) => f.startsWith(".vercel/output/functions/autre.func/")))
    const [entry] = await manifest(root, [".vercel/output/functions/autre.func"])
    assert.equal((entry?.mode ?? 0) & 0o170000, 0o120000)
    assert.equal(entry?.sha, sha1(new TextEncoder().encode("api.func")))
    assert.equal(entry && (await contentOf(entry)).toString(), "api.func")
  })

  it("calcule SHA-1 et taille", async () => {
    const root = await sampleProject()
    const [entry] = await manifest(root, [".vercel/output/static/index.html"])
    assert.equal(entry?.sha, sha1(new TextEncoder().encode("<h1>Bonjour</h1>")))
    assert.equal(entry?.size, 16)
  })
})

describe("envoi", () => {
  it("n'envoie que les fichiers manquants, une fois par contenu", async () => {
    const root = await sampleProject()
    const entries = await manifest(root, await outputFiles(root))
    const known = entries.find((e) => e.file.endsWith("config.json"))?.sha ?? ""
    const api = await fakeApi({ known: [known] })
    servers.push(api)
    const client = createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep })
    const sent = await uploadMissing(client, entries)
    // 5 fichiers, 4 contenus (deux pages identiques), 1 déjà connu.
    assert.equal(sent, 3)
    assert.equal(api.calls.filter((c) => c.method === "PUT").length, 3)
  })

  it("pool : à la première erreur, plus aucun élément pris ; les envois en cours finissent ; la première erreur remonte", async () => {
    const delay = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
    /** @type {number[]} */
    const started = []
    let finished = 0
    const items = Array.from({ length: 10 }, (_, index) => index + 1)
    await assert.rejects(
      pool(items, 3, async (item) => {
        started.push(item)
        try {
          if (item === 1) return await delay(5).then(() => Promise.reject(new Error("a")))
          if (item === 2) return await delay(10).then(() => Promise.reject(new Error("b")))
          await delay(30)
        } finally {
          finished++
        }
      }),
      /^Error: a$/,
    )
    assert.deepEqual(started, [1, 2, 3])
    assert.equal(finished, 3)
  })

  it("uploadMissing : un envoi refusé arrête les autres files", async () => {
    const root = await sampleProject()
    const entries = await manifest(root, await outputFiles(root))
    const shas = [...new Set(entries.map((e) => e.sha))]
    let uploads = 0
    const client = /** @type {any} */ ({
      missing: async () => ({ missing: shas }),
      upload: async () => {
        const call = ++uploads
        await new Promise((resolve) => setTimeout(resolve, call === 1 ? 5 : 20))
        if (call === 1) throw new Error("refus 422")
      },
    })
    assert.ok(shas.length > 2)
    await assert.rejects(uploadMissing(client, entries, 2), /refus 422/)
    assert.equal(uploads, 2)
  })
})

describe("erreurs de l'API", () => {
  it("rend un problem+json lisible, avec ses champs", async () => {
    const api = await fakeApi({
      override: (req) =>
        req.path === "/deployments"
          ? {
              status: 422,
              json: {
                type: "https://hgdc.ch/problems/validation-failed",
                title: "Requête invalide",
                status: 422,
                detail: "2 fichier(s) pas encore envoyé(s).",
                errors: { files: "Manquent : abc" },
              },
            }
          : undefined,
    })
    servers.push(api)
    const client = createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep })
    await assert.rejects(client.create({ target: "preview", files: [] }), (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.status, 422)
      assert.equal(error.code, "validation-failed")
      assert.match(error.message, /422, validation-failed\) : 2 fichier\(s\) pas encore envoyé\(s\)\./)
      assert.match(error.message, /- files : Manquent : abc/)
      return true
    })
    // Un 422 ne se réessaie pas.
    assert.equal(api.calls.length, 1)
  })

  it("dit la clé refusée sans la citer", async () => {
    const api = await fakeApi()
    servers.push(api)
    const client = createClient({ api: api.api, token: "wrong-key", project: "site", sleep: noSleep })
    await assert.rejects(client.settings(), (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.status, 401)
      assert.doesNotMatch(error.message, /wrong-key/)
      return true
    })
  })

  it("lit une réponse qui n'est pas du JSON", async () => {
    const response = new Response("<html>Bad gateway</html>", { status: 502, statusText: "Bad Gateway" })
    const { problemOf } = await import("../src/api.js")
    const error = await problemOf(response)
    assert.match(error.message, /502\) : Bad Gateway/)
    assert.equal(error.retryable, true)
  })
})

describe("délai et nouvel essai", () => {
  it("réessaie un 503 puis réussit, et suit Retry-After d'un 429", async () => {
    let round = 0
    const api = await fakeApi({
      override: (req) => {
        if (req.path !== "") return undefined
        round++
        if (round === 1) return { status: 503, json: { status: 503, title: "Indisponible" } }
        if (round === 2) return { status: 429, json: { status: 429, title: "Trop" }, headers: { "retry-after": "3" } }
        return undefined
      },
    })
    servers.push(api)
    /** @type {number[]} */
    const waits = []
    const client = createClient({
      api: api.api,
      token: "test-key",
      project: "site",
      sleep: async (ms) => {
        waits.push(ms)
      },
      random: () => 0.5,
    })
    const settings = await client.settings()
    assert.equal(settings.name, "site")
    // 503 : moitié du plafond d'1 s, tirée au hasard. 429 : le Retry-After de 3 s, plus long que le tirage.
    assert.deepEqual(waits, [500, 3000])
  })

  it("s'arrête après le nombre d'essais permis", async () => {
    const api = await fakeApi({ override: () => ({ status: 503, json: { status: 503, title: "Indisponible" } }) })
    servers.push(api)
    const client = createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep, attempts: 3 })
    await assert.rejects(client.settings(), /503/)
    assert.equal(api.calls.length, 3)
  })

  it("ne réessaie pas une création sur un 500 : elle a pu avoir lieu", async () => {
    const api = await fakeApi({ override: (req) => (req.path === "/deployments" ? { status: 500, json: { status: 500 } } : undefined) })
    servers.push(api)
    const client = createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep })
    await assert.rejects(client.create({ target: "preview", files: [] }), /500/)
    assert.equal(api.calls.length, 1)
  })

  it("coupe un appel trop long et le dit", async () => {
    const hanging = /** @type {typeof fetch} */ (
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })))
        })
    )
    const client = createClient({ api: "http://127.0.0.1:9", token: "k", project: "p", fetch: hanging, sleep: noSleep, attempts: 2, timeoutMs: 50 })
    await assert.rejects(client.state("x"), /délai dépassé/)
  })

  it("double le plafond de l'attente entre deux essais, 15 s au plus ; l'attente est tirée entre 0 et ce plafond", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => backoffCap(n)), [1000, 2000, 4000, 8000, 15000, 15000])
    assert.deepEqual([1, 3, 6].map((n) => backoff(n, () => 0)), [0, 0, 0])
    assert.deepEqual([1, 3, 6].map((n) => backoff(n, () => 0.5)), [500, 2000, 7500])
    assert.deepEqual([1, 3, 6].map((n) => backoff(n, () => 0.999999)), [999, 3999, 14999])
  })
})

describe("journal suivi", () => {
  it("reprend un flux coupé sans réafficher une ligne vue", async () => {
    const line = (/** @type {string} */ id) => ({ type: "log", id, text: `ligne ${id}`, level: "info" })
    const api = await fakeApi({
      logs: [[line("1"), line("2")], [line("1"), line("2"), line("3"), { type: "state", id: "dpl_1", url: "u", status: "ready", done: true, errorMessage: null }]],
      override: (req) =>
        req.path === "/deployments/dpl_1" ? { json: { id: "dpl_1", url: "u", status: "building", done: false, errorMessage: null } } : undefined,
    })
    servers.push(api)
    const client = createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep })
    /** @type {string[]} */
    const printed = []
    const state = await follow(client, "dpl_1", { print: (l) => printed.push(l), sleep: noSleep })
    assert.equal(state.status, "ready")
    assert.deepEqual(printed, ["ligne 1", "ligne 2", "ligne 3"])
  })

  it("abandonne passé le délai", async () => {
    let t = 0
    const api = await fakeApi({
      logs: Array.from({ length: 5 }, () => []),
      override: (req) =>
        req.path === "/deployments/dpl_1" ? { json: { id: "dpl_1", url: "u", status: "building", done: false, errorMessage: null } } : undefined,
    })
    servers.push(api)
    const client = createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep })
    await assert.rejects(
      follow(client, "dpl_1", { print: () => {}, sleep: noSleep, deadlineMs: 3, now: () => t++ }),
      /n'a pas fini dans le délai/,
    )
  })
})

describe("déploiement complet", () => {
  it("build, envoi, création rattachée au build, journal jusqu'à prêt", async () => {
    const root = await sampleProject()
    const ready = { type: "state", id: "dpl_1", url: "https://site.hgdc.cloud", status: "ready", done: true, errorMessage: null }
    const log = (/** @type {string} */ id, /** @type {string} */ text, stream = "ci") => ({ type: "log", id, text, level: "info", stream })
    // Le journal du serveur rend d'abord les lignes du build déjà affichées, puis la publication.
    const api = await fakeApi({ logs: [[log("1", "Building…"), log("2", "••••"), log("3", "Publication", "publish"), ready]] })
    /** @type {string[]} */
    const printed = []
    servers.push(api)
    /** @type {string[]} */
    const masked = []
    /** @type {string[]} */
    const seenEnv = []
    const result = await deploy({
      client: createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep }),
      root,
      production: false,
      meta: { branch: "main", commitSha: "abcdef1", runUrl: "https://github.com/o/r/actions/runs/1" },
      print: (line) => printed.push(line),
      mask: (value) => masked.push(value),
      build: fakeBuild(0, seenEnv),
    })
    assert.deepEqual(result, { id: "dpl_1", url: "https://site.hgdc.cloud", status: "ready", ok: true })
    assert.deepEqual(masked, ["secret-value"])
    assert.deepEqual(seenEnv, ["PUBLIC_A", "SECRET_B"])
    const opened = api.calls.find((c) => c.path === "/builds")
    assert.deepEqual(JSON.parse(opened?.body.toString() ?? "{}"), {
      target: "preview",
      branch: "main",
      commitSha: "abcdef1",
      runUrl: "https://github.com/o/r/actions/runs/1",
    })
    const lines = api.calls.find((c) => c.path === "/builds/bld_1/logs")
    assert.deepEqual(JSON.parse(lines?.body.toString() ?? "{}").lines, ["Building…", "secret-value printed by a careless script"])
    const created = /** @type {{ build: string, meta: object, files: Array<{ file: string }> }} */ (api.created())
    assert.equal(created.build, "bld_1")
    assert.deepEqual(created.meta, { branch: "main", commitSha: "abcdef1" })
    assert.equal(created.files.length, 5)
    assert.ok(!api.calls.some((c) => c.path === "/builds/bld_1/fail"))
    assert.equal(printed.filter((l) => l === "Building…").length, 1)
    assert.equal(printed.filter((l) => l === "Publication").length, 1)
  })

  it("un build raté ferme le build dans Déploiements, sans créer de déploiement", async () => {
    const root = await sampleProject()
    const api = await fakeApi()
    servers.push(api)
    await assert.rejects(
      deploy({
        client: createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep }),
        root,
        production: true,
        meta: {},
        print: () => {},
        build: fakeBuild(2),
      }),
      /Le build a échoué \(code 2\)/,
    )
    const failed = api.calls.find((c) => c.path === "/builds/bld_1/fail")
    assert.deepEqual(JSON.parse(failed?.body.toString() ?? "{}"), { message: "Le build a échoué (code 2).", canceled: false })
    assert.ok(!api.calls.some((c) => c.path === "/deployments"))
    assert.equal(api.calls.find((c) => c.path === "/env")?.query.get("target"), "production")
  })

  it("un déploiement fini en erreur rend ok: false sans fermer le build", async () => {
    const root = await sampleProject()
    const api = await fakeApi({
      logs: [[{ type: "state", id: "dpl_1", url: "u", status: "error", done: true, errorMessage: "Aucun fichier statique" }]],
    })
    servers.push(api)
    const result = await deploy({
      client: createClient({ api: api.api, token: "test-key", project: "site", sleep: noSleep }),
      root,
      production: false,
      meta: {},
      print: () => {},
      build: fakeBuild(0),
    })
    assert.equal(result.ok, false)
    assert.equal(result.status, "error")
    assert.ok(!api.calls.some((c) => c.path === "/builds/bld_1/fail"))
  })
})

describe("build", () => {
  it("écrit les réglages sans les valeurs vides", () => {
    assert.deepEqual(
      projectJson({ id: "p", framework: "astro", rootDirectory: null, installCommand: "", buildCommand: null, outputDirectory: null, nodeVersion: "24.x" }),
      { projectId: "p", orgId: "basalte", settings: { framework: "astro", nodeVersion: "24.x" } },
    )
  })

  it("ne transmet jamais la clé au build", () => {
    const env = buildEnv({ PATH: "/bin", BASALTE_TOKEN: "k", VERCEL_TOKEN: "v", INPUT_TOKEN: "i" }, { A: "1" })
    assert.deepEqual(env, { PATH: "/bin", A: "1" })
  })

  it("ne transmet pas le paquet de `npx -p` : le `npx vercel` du build installerait sinon le mauvais paquet", () => {
    assert.deepEqual(buildEnv({ PATH: "/bin", npm_config_package: "github:x/y" }, {}), { PATH: "/bin" })
  })

  it("lance la commande, passe les variables et remet l'ancien project.json", async () => {
    const root = await mkdtemp(join(tmpdir(), "basalte-deploy-"))
    await mkdir(join(root, ".vercel"))
    await writeFile(join(root, ".vercel/project.json"), '{"old":true}')
    /** @type {string[]} */
    const lines = []
    const script = [
      "const fs=require('fs');",
      "console.log(fs.readFileSync('.vercel/project.json','utf8'));",
      "console.log('A='+process.env.A+' token='+(process.env.BASALTE_TOKEN??'absent'));",
      "process.exit(3)",
    ].join("")
    await writeFile(join(root, "build.cjs"), script)
    process.env.BASALTE_TOKEN = "never-seen"
    try {
      const code = await runBuild({
        root,
        settings: { id: "p", framework: null, rootDirectory: null, installCommand: null, buildCommand: null, outputDirectory: null, nodeVersion: null },
        production: false,
        env: { A: "1" },
        onLine: (line) => lines.push(line),
        command: [process.execPath, "build.cjs"],
      })
      assert.equal(code, 3)
    } finally {
      delete process.env.BASALTE_TOKEN
    }
    assert.deepEqual(lines, ['{"projectId":"p","orgId":"basalte","settings":{}}', "A=1 token=absent"])
    assert.equal(await readFile(join(root, ".vercel/project.json"), "utf8"), '{"old":true}')
  })

  const settingsAt = (/** @type {string | null} */ rootDirectory) => ({
    id: "p",
    framework: null,
    rootDirectory,
    installCommand: null,
    buildCommand: null,
    outputDirectory: null,
    nodeVersion: null,
  })

  it("donne basalte.json au build sous le nom vercel.json, puis le remet", async () => {
    const root = await mkdtemp(join(tmpdir(), "basalte-deploy-"))
    await mkdir(join(root, "site"))
    await writeFile(join(root, "site/basalte.json"), '{"cleanUrls":true}')
    await writeFile(join(root, "build.cjs"), "console.log(require('fs').readFileSync('site/vercel.json','utf8'))")
    /** @type {string[]} */
    const lines = []
    const code = await runBuild({
      root,
      settings: settingsAt("site"),
      production: false,
      env: {},
      onLine: (line) => lines.push(line),
      command: [process.execPath, "build.cjs"],
    })
    assert.equal(code, 0)
    assert.deepEqual(lines, ['{"cleanUrls":true}'])
    assert.equal(await readFile(join(root, "site/basalte.json"), "utf8"), '{"cleanUrls":true}')
    await assert.rejects(readFile(join(root, "site/vercel.json")))
  })

  it("refuse un basalte.json à côté d'un vercel.json, sans rien toucher", async () => {
    const root = await mkdtemp(join(tmpdir(), "basalte-deploy-"))
    await writeFile(join(root, "basalte.json"), "{}")
    await writeFile(join(root, "vercel.json"), '{"a":1}')
    await assert.rejects(
      runBuild({ root, settings: settingsAt(null), production: false, env: {}, onLine: () => {}, command: [process.execPath, "-e", ""] }),
      /Garde un seul fichier/,
    )
    assert.equal(await readFile(join(root, "vercel.json"), "utf8"), '{"a":1}')
    assert.equal(await readFile(join(root, "basalte.json"), "utf8"), "{}")
  })
})

describe("clé et sorties", () => {
  it("lit la clé dans le fichier de l'action, puis le retire ; sinon dans BASALTE_TOKEN", async () => {
    const dir = await mkdtemp(join(tmpdir(), "basalte-deploy-"))
    const file = join(dir, "token")
    await writeFile(file, "hgdc_host_abc\n")
    assert.equal(tokenOf({ BASALTE_TOKEN_FILE: file, BASALTE_TOKEN: "autre" }), "hgdc_host_abc")
    await assert.rejects(readFile(file))
    assert.equal(tokenOf({ BASALTE_TOKEN: "poste" }), "poste")
    assert.equal(tokenOf({}), undefined)
  })

  it("refuse une sortie sur plusieurs lignes", () => {
    assert.equal(outputLines({ url: "https://x", status: "ready" }), "url=https://x\nstatus=ready\n")
    assert.throws(() => outputLines({ url: "https://x\nstatus=ready" }), /plusieurs lignes/)
  })

  it("refuse un dossier de projet hors du dépôt", async () => {
    const root = await mkdtemp(join(tmpdir(), "basalte-deploy-"))
    await assert.rejects(
      runBuild({
        root,
        settings: { id: "p", framework: null, rootDirectory: "../ailleurs", installCommand: null, buildCommand: null, outputDirectory: null, nodeVersion: null },
        production: false,
        env: {},
        onLine: () => {},
        command: [process.execPath, "-e", ""],
      }),
      /hors du dépôt/,
    )
  })
})

describe("méta", () => {
  it("prend la branche donnée avant celle du run (repository_dispatch)", () => {
    const root = tmpdir()
    assert.equal(metaOf({ BASALTE_BRANCH: "feat/x", GITHUB_REF_NAME: "main" }, root).branch, "feat/x")
    assert.equal(metaOf({ BASALTE_BRANCH: "", GITHUB_REF_NAME: "main" }, root).branch, "main")
  })
})
