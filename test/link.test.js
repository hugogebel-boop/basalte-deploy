// `basalte link` et `basalte unlink`, et l'ordre de résolution du projet (--project, BASALTE_PROJECT, lien le plus
// proche jusqu'au dossier qui contient `.git`), sur l'exécutable, contre la fausse API.

import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"

import { api, cleanEnv, deployEnv, KEY, onlyJson, runCli } from "./helpers.js"

/** @param {string} url @param {Record<string, string>} [extra] */
const envOf = (url, extra = {}) => cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: url, ...extra })

/** Un dépôt neuf (avec `.git`, qui borne la recherche du lien). */
async function repo() {
  const dir = await mkdtemp(join(tmpdir(), "basalte-link-"))
  await mkdir(join(dir, ".git"))
  return dir
}

/** @param {Awaited<ReturnType<typeof api>>} server */
const listCalls = (server) => server.calls.filter((call) => call.method === "GET" && call.path === "/deployments")

describe("link", () => {
  it("écrit le projet (identifiant) et l'API hors défaut, ajoute .basalte/ au .gitignore une fois", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const cwd = await repo()
    await writeFile(join(cwd, ".gitignore"), "node_modules")
    const linked = await runCli(["link", "--project", "site"], { env, cwd })
    assert.equal(linked.code, 0, linked.stderr)
    assert.match(linked.stderr, /Dossier lié au projet site \(prj_1\)/)
    assert.match(linked.stderr, /\.basalte\/ ajouté à \.gitignore/)
    assert.deepEqual(JSON.parse(await readFile(join(cwd, ".basalte", "project.json"), "utf8")), { project: "prj_1", api: server.api })
    assert.equal(await readFile(join(cwd, ".gitignore"), "utf8"), "node_modules\n.basalte/\n")
    const again = await runCli(["link", "--project", "prj_1", "--json"], { env, cwd })
    assert.equal(onlyJson(again.stdout).gitignore, "present")
    assert.equal(await readFile(join(cwd, ".gitignore"), "utf8"), "node_modules\n.basalte/\n")
    assert.ok(!(await readFile(join(cwd, ".basalte", "project.json"), "utf8")).includes(KEY))
  })

  it("sans .gitignore, n'en crée pas et le dit", async () => {
    const server = await api()
    const cwd = await repo()
    const linked = await runCli(["link", "--project", "site", "--json"], { env: await envOf(server.api), cwd })
    assert.equal(onlyJson(linked.stdout).gitignore, "absent")
    assert.ok(!existsSync(join(cwd, ".gitignore")))
  })

  it("hors terminal sans --project : code 2, aucun appel ; projet inconnu : code 4, rien d'écrit", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const cwd = await repo()
    const refused = await runCli(["link"], { env, cwd })
    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /--project/)
    assert.equal(server.calls.length, 0)
    assert.equal((await runCli(["link", "--project", "autre"], { env, cwd })).code, 4)
    assert.ok(!existsSync(join(cwd, ".basalte")))
  })
})

describe("résolution du projet", () => {
  it("le lien le plus proche sert sans --project ; --project et BASALTE_PROJECT passent avant", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const cwd = await repo()
    assert.equal((await runCli(["link", "--project", "site"], { env, cwd })).code, 0)
    const sub = join(cwd, "src", "pages")
    await mkdir(sub, { recursive: true })
    const listed = await runCli(["deployments", "list"], { env, cwd: sub })
    assert.equal(listed.code, 0, listed.stderr)
    await runCli(["deployments", "list", "--project", "flag"], { env, cwd: sub })
    await runCli(["deployments", "list"], { env: await envOf(server.api, { BASALTE_PROJECT: "variable" }), cwd: sub })
    assert.deepEqual(listCalls(server).map((call) => call.project), ["prj_1", "flag", "variable"])
  })

  it("--debug dit d'où vient le projet, en texte seulement", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const cwd = await repo()
    await runCli(["link", "--project", "site"], { env, cwd })
    const text = await runCli(["deployments", "list", "--debug"], { env, cwd })
    assert.match(text.stderr, /^\[debug\] projet prj_1, lu dans .*project\.json$/m)
    const json = await runCli(["deployments", "list", "--debug", "--json"], { env, cwd })
    assert.doesNotMatch(json.stderr, /lu dans/)
    assert.doesNotMatch((await runCli(["deployments", "list"], { env, cwd })).stderr, /lu dans/)
  })

  it("la recherche s'arrête au dossier qui contient .git", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const outer = await mkdtemp(join(tmpdir(), "basalte-link-"))
    await runCli(["link", "--project", "site"], { env, cwd: outer })
    const inner = join(outer, "depot")
    await mkdir(join(inner, ".git"), { recursive: true })
    const missing = await runCli(["deployments", "list"], { env, cwd: inner })
    assert.equal(missing.code, 2)
    assert.match(missing.stderr, /basalte link/)
  })

  it("un lien vers une autre API est refusé sans l'option qui la confirme : la clé ne part pas", async () => {
    const server = await api()
    const cwd = await repo()
    await mkdir(join(cwd, ".basalte"))
    await writeFile(join(cwd, ".basalte", "project.json"), JSON.stringify({ project: "prj_1", api: "https://ailleurs.example" }))
    const refused = await runCli(["deployments", "list"], { env: await envOf(server.api), cwd })
    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /--api https:\/\/ailleurs\.example/)
    assert.equal(server.calls.length, 0)
  })

  it("un lien illisible : code 2 ; unlink le retire quand même", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const cwd = await repo()
    await mkdir(join(cwd, ".basalte"))
    await writeFile(join(cwd, ".basalte", "project.json"), "{ pas du json")
    const broken = await runCli(["deployments", "list"], { env, cwd })
    assert.equal(broken.code, 2)
    assert.match(broken.stderr, /illisible/)
    assert.equal((await runCli(["unlink"], { env, cwd })).code, 0)
    assert.ok(!existsSync(join(cwd, ".basalte")))
  })

  it("deploy lit le lien du dossier du projet (--cwd)", async () => {
    const server = await api()
    const root = await repo()
    const site = join(root, "site")
    await mkdir(join(site, ".basalte"), { recursive: true })
    await writeFile(join(site, ".basalte", "project.json"), JSON.stringify({ project: "prj_1" }))
    const deployed = await runCli(["deploy", "--cwd", "site", "--api", server.api, "--json"], { env: await deployEnv({ BASALTE_TOKEN: KEY }), cwd: root })
    // Le lien sans `api` vaut l'API par défaut : une autre adresse passe, le lien ne la contredit pas.
    assert.equal(deployed.code, 0, deployed.stderr)
    assert.ok(server.calls.some((call) => call.method === "POST" && call.path === "/deployments" && call.project === "prj_1"))
  })
})

describe("unlink", () => {
  it("retire le lien le plus proche et son dossier vide ; sans lien, le dit", async () => {
    const server = await api()
    const env = await envOf(server.api)
    const cwd = await repo()
    await runCli(["link", "--project", "site"], { env, cwd })
    const sub = join(cwd, "src")
    await mkdir(sub)
    const removed = await runCli(["unlink", "--json"], { env, cwd: sub })
    assert.equal(removed.code, 0, removed.stderr)
    assert.equal(onlyJson(removed.stdout).unlinked, true)
    assert.ok(!existsSync(join(cwd, ".basalte")))
    const nothing = await runCli(["unlink"], { env, cwd })
    assert.equal(nothing.code, 0)
    assert.match(nothing.stderr, /rien à retirer/)
  })
})
