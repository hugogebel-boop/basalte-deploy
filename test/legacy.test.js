// Les noms d'avant `hgdc` (la CLI s'appelait `basalte`) marchent encore : variables BASALTE_*, `basalte.json`, `.basalte/`,
// `~/.config/basalte/auth.json`, et le paquet npm `basalte`.

import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"
import { fileURLToPath } from "node:url"

import { buildEnv, useProjectConfig } from "../src/build.js"
import { withCurrentNames } from "../src/names.js"
import { authFile, findToken, removeToken, saveAuth } from "../src/token.js"
import { api, cleanEnv, KEY, runCli } from "./helpers.js"

const temp = (/** @type {string} */ name) => mkdtemp(join(tmpdir(), `hgdc-${name}-`))

describe("anciens noms : variables", () => {
  it("une variable BASALTE_* répond sous son nouveau nom, qui gagne s'il est posé", () => {
    const env = withCurrentNames({ BASALTE_ORG: "ancienne", BASALTE_API: "https://a.test", HGDC_API: "https://b.test" })
    assert.equal(env.HGDC_ORG, "ancienne")
    assert.equal(env.HGDC_API, "https://b.test")
  })

  it("un ancien fichier de clé ne passe pas devant une nouvelle clé", () => {
    const env = withCurrentNames({ HGDC_TOKEN: "nouvelle", BASALTE_TOKEN_FILE: "/tmp/ancienne" })
    assert.deepEqual(findToken(env), { token: "nouvelle", source: "HGDC_TOKEN" })
  })

  it("la clé n'arrive jamais au build, sous aucun de ses noms", () => {
    const env = buildEnv({ HGDC_TOKEN: "a", HGDC_TOKEN_FILE: "b", BASALTE_TOKEN: "c", BASALTE_TOKEN_FILE: "d", PATH: "p" }, {})
    assert.deepEqual(env, { PATH: "p" })
  })

  it("la CLI se sert de BASALTE_TOKEN, BASALTE_API et d'un lien .basalte/ ; `link` puis `unlink` ne le laissent pas revenir", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api })
    delete env.HGDC_API
    const cwd = await temp("lien")
    await mkdir(join(cwd, ".git"))
    await mkdir(join(cwd, ".basalte"))
    await writeFile(join(cwd, ".basalte", "project.json"), JSON.stringify({ project: "prj_1", api: server.api }))
    const listed = await runCli(["deployments", "list"], { env, cwd })
    assert.equal(listed.code, 0, listed.stderr)
    assert.equal((await runCli(["link", "--project", "site"], { env, cwd })).code, 0)
    assert.equal((await runCli(["unlink"], { env, cwd })).code, 0)
    assert.equal(existsSync(join(cwd, ".basalte", "project.json")) || existsSync(join(cwd, ".hgdc")), false)
  })
})

describe("anciens noms : connexion enregistrée", () => {
  it("se lit sous l'ancien dossier, passe au nouveau à la première écriture, et se retire des deux", async () => {
    const env = { XDG_CONFIG_HOME: await temp("config") }
    const legacy = join(env.XDG_CONFIG_HOME, "basalte", "auth.json")
    await mkdir(join(env.XDG_CONFIG_HOME, "basalte"))
    await writeFile(legacy, JSON.stringify({ token: "ancienne" }))
    assert.deepEqual(findToken(env), { token: "ancienne", source: legacy })
    const file = saveAuth(env, { token: "nouvelle" })
    assert.equal(file, join(env.XDG_CONFIG_HOME, "hgdc", "auth.json"))
    assert.equal(existsSync(legacy), false)
    assert.deepEqual(findToken(env), { token: "nouvelle", source: file })
    await writeFile(legacy, JSON.stringify({ token: "ancienne" }))
    assert.equal(removeToken(env), true)
    assert.equal(existsSync(legacy) || existsSync(authFile(env)), false)
    assert.equal(removeToken(env), false)
  })
})

describe("anciens noms : fichiers et paquet", () => {
  it("basalte.json sert au build comme hgdc.json ; les deux ensemble sont refusés", async () => {
    const dir = await temp("reglages")
    await writeFile(join(dir, "basalte.json"), '{"cleanUrls":true}')
    const restore = await useProjectConfig(dir)
    assert.equal(await readFile(join(dir, "vercel.json"), "utf8"), '{"cleanUrls":true}')
    await restore()
    assert.equal(existsSync(join(dir, "basalte.json")), true)
    await writeFile(join(dir, "hgdc.json"), "{}")
    await assert.rejects(useProjectConfig(dir), /un hgdc\.json et un basalte\.json/)
  })

  it("le paquet `basalte` a le même code, la même version et ses deux commandes", async () => {
    const root = await temp("paquet")
    const source = fileURLToPath(new URL("..", import.meta.url))
    await mkdir(join(root, "scripts"))
    for (const file of ["package.json", "scripts/legacy-package.js"]) await cp(join(source, file), join(root, file))
    execFileSync(process.execPath, [join(root, "scripts/legacy-package.js")])
    const [now, legacy] = await Promise.all([source, root].map(async (dir) => JSON.parse(await readFile(join(dir, "package.json"), "utf8"))))
    assert.equal(now.name, "@hgdc/cli")
    assert.deepEqual(now.bin, { hgdc: "src/cli.js" })
    assert.equal(legacy.name, "basalte")
    assert.deepEqual(legacy.bin, { basalte: "src/cli.js", "basalte-deploy": "src/alias.js" })
    assert.deepEqual([legacy.version, legacy.exports], [now.version, now.exports])
  })
})
