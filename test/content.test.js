import assert from "node:assert/strict"
import { mkdtemp, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"

import basalteContent from "../src/content/astro.js"
import { markPlugin, readContent, withBridge } from "../src/content/build.js"
import { openToEditor } from "../src/content/frame.js"
import { localizer, plain, rich, unmark } from "../src/content/index.js"
import { fieldOf, mark, markDocument, readMark, segment } from "../src/content/marks.js"

test("un repère se relit, et part même d'un texte coupé", () => {
  const marked = mark("home#hero/title", "Bonjour à tous")
  assert.deepEqual(readMark(marked), { path: "home#hero/title", text: "Bonjour à tous" })
  assert.equal(unmark(marked), "Bonjour à tous")
  assert.deepEqual(marked.split(" ").map(unmark), ["Bonjour", "à", "tous"])
  assert.equal(unmark(marked.slice(0, 6)), "")
  assert.equal(readMark("Bonjour"), null)
})

test("une clé hors ASCII ou avec une barre garde une adresse lisible", () => {
  assert.equal(segment("né/e*"), "n%C3%A9%2Fe%2A")
  const path = `home#${segment("né/e*")}`
  assert.equal(readMark(mark(path, "x"))?.path, path)
})

test("seuls les textes lus par une personne sont repérés", () => {
  const source = {
    slug: "tunnel-de-base",
    title: "Tunnel de base",
    status: "done",
    href: "Contact",
    date: "2026-01-02",
    photo: "/images/a.webp",
    empty: "",
    count: 3,
    on: true,
    none: null,
    tags: ["Tunnels", "eau"],
  }
  const marked = /** @type {any} */ (markDocument("p", source, {}))
  assert.equal(readMark(marked.title)?.path, "p#title")
  assert.equal(readMark(marked.tags[0])?.path, "p#tags/0")
  for (const key of ["slug", "status", "href", "date", "photo", "empty", "count", "on", "none"])
    assert.equal(marked[key], source[/** @type {keyof typeof source} */ (key)], key)
  assert.equal(marked.tags[1], "eau")
})

test("le réglage d'un champ l'emporte sur la déduction", () => {
  const fields = { "p#code": { type: /** @type {const} */ ("code") }, "p#items/*/word": { type: /** @type {const} */ ("text") } }
  const marked = /** @type {any} */ (markDocument("p", { code: "CH", items: [{ word: "ou" }] }, fields))
  assert.equal(marked.code, "CH")
  assert.equal(readMark(marked.items[0].word)?.path, "p#items/0/word")
  assert.equal(fieldOf(fields, "p#items/0/other"), undefined)
  assert.equal(fieldOf({}, "constructor"), undefined)
})

test("la langue se choisit valeur par valeur, le reste est commun", () => {
  const read = localizer(["en", "fr"], "en")
  const data = { phone: "021", title: { en: "Hello", fr: "Bonjour" }, list: [{ en: "One", fr: "" }], code: { ch: "x", fr: "y" } }
  assert.deepEqual(read(data, "fr"), { phone: "021", title: "Bonjour", list: ["One"], code: { ch: "x", fr: "y" } })
  assert.deepEqual(read({ a: { en: ["1", "2"], fr: ["1"] } }, "en"), { a: ["1", "2"] })
})

test("une traduction absente montre l'autre langue, mais se corrige à sa place", () => {
  const read = localizer(["en", "fr"], "en")
  const marked = markDocument("home", { title: { en: "Hello there", fr: "" } }, {})
  const { title } = /** @type {{ title: string }} */ (read(marked, "fr"))
  assert.deepEqual(readMark(title), { path: "home#title/fr", text: "Hello there" })
})

test("le texte enrichi n'accepte que sa mise en forme", () => {
  assert.equal(rich("*Experts* en **sol**"), "<em>Experts</em> en <strong>sol</strong>")
  assert.equal(rich("*a*", { em: "accent" }), '<em class="accent">a</em>')
  assert.equal(rich("[Écrire](/contact)"), '<a href="/contact">Écrire</a>')
  assert.equal(rich("[x](javascript:alert(1))").includes("<a"), false)
  assert.equal(rich('[x](//evil.ch)').includes("<a"), false)
  assert.equal(rich('<img src=x onerror="a">'), "&lt;img src=x onerror=&quot;a&quot;&gt;")
  assert.equal(rich('[a](/"onclick="x)').includes('onclick="'), false)
  assert.equal(rich("un\ndeux"), "un<br>deux")
  assert.equal(plain("*Experts* en **sol**, [ici](/a)"), "Experts en sol, ici")
})

test("les repères restent autour d'un texte enrichi", () => {
  const html = rich(mark("home#t", "*Experts* suisses"))
  assert.equal(readMark(html)?.text, "<em>Experts</em> suisses")
})

test("l'accent se rend dans la balise du site, et le repère dit laquelle", () => {
  const style = /** @type {const} */ ({ em: "accent", emTag: "span" })
  assert.equal(rich("*a* b", style), '<span class="accent">a</span> b')
  const [path, rest] = (readMark(rich(mark("home#t", "*a*"), style))?.path ?? "").split("~")
  assert.equal(path, "home#t")
  assert.deepEqual(JSON.parse(decodeURIComponent(rest ?? "")), style)
})

test("le greffon ne touche que les fichiers du dossier de contenu", () => {
  const plugin = markPlugin("/site/src/content", {})
  const code = JSON.stringify({ title: "Bonjour" })
  assert.equal(plugin.transform(code, "/site/src/autre/home.json"), null)
  assert.equal(plugin.transform(code, "/site/src/content-2/home.json"), null)
  const result = plugin.transform(code, "/site/src/content/a/home.json?import")
  assert.equal(readMark(JSON.parse(result?.code ?? "").title)?.path, "a/home#title")
})

test("le pont passe avant tout script de la page", () => {
  const html = withBridge('<html><head lang="fr"><script>1</script></head><header></header></html>', "https://app.hgdc.ch")
  assert.match(html, /<head lang="fr"><meta name="robots" content="noindex"><script src="https:\/\/app\.hgdc\.ch\/contenu\/pont\.js"><\/script><script>1/)
  assert.equal(html.match(/pont\.js/g)?.length, 1)
})

test("les fichiers se lisent par nom, dossiers compris", async () => {
  const dir = await mkdtemp(join(tmpdir(), "contenu-"))
  await mkdir(join(dir, "projets"))
  await writeFile(join(dir, "home.json"), '{"a":1}')
  await writeFile(join(dir, "projets", "un.json"), "[]")
  await writeFile(join(dir, "note.txt"), "x")
  assert.deepEqual(await readContent(dir), { home: { a: 1 }, "projets/un": [] })
})

const output = async (/** @type {boolean} */ editable) => {
  const root = await mkdtemp(join(tmpdir(), "basalte-cadre-"))
  await mkdir(join(root, ".vercel/output/static/_basalte"), { recursive: true })
  const file = join(root, ".vercel/output/config.json")
  const site = { src: "^(?:/(.*))$", headers: { "Content-Security-Policy": "frame-ancestors 'self'" }, continue: true }
  await writeFile(file, JSON.stringify({ version: 3, routes: [site, { handle: "filesystem" }, { src: "/.*", status: 404 }] }))
  if (editable) await writeFile(join(root, ".vercel/output/static/_basalte/content.json"), JSON.stringify({ version: 1 }))
  return { root, read: async () => JSON.parse(await readFile(file, "utf8")) }
}

test("seule la version modifiable accepte le cadre de l'Espace HGDC, après les en-têtes du site", async () => {
  const { root, read } = await output(true)
  assert.equal(await openToEditor(root), true)
  const { routes } = await read()
  assert.equal(routes.length, 5)
  assert.equal(routes[0].headers["Content-Security-Policy"], "frame-ancestors 'self'")
  assert.equal(routes[1].headers["content-security-policy"], "frame-ancestors https://app.hgdc.ch")
  assert.equal(routes[1].continue, true)
  assert.equal(new RegExp(routes[2].src).test("/_basalte/content.json"), true)
  assert.equal(routes[2].dest, "/_basalte/introuvable")
  assert.equal(routes[3].handle, "filesystem")
  const matches = (/** @type {string} */ path) => new RegExp(routes[1].src).test(path)
  assert.deepEqual(["/_basalte", "/_basalte/site/fr", "/", "/_basaltes", "/fr/_basalte/x"].map(matches), [true, true, false, false, false])
})

test("un site sans contenu modifiable garde ses routes", async () => {
  const { root, read } = await output(false)
  assert.equal(await openToEditor(root), false)
  assert.equal((await read()).routes.length, 3)
})

/** Joue la fin du build public, avec un dossier de contenu illisible, absent, ou un adaptateur. @param {{ json?: string, adapter?: string }} given */
async function endOfBuild({ json, adapter }) {
  const root = await mkdtemp(join(tmpdir(), "basalte-fin-"))
  if (json !== undefined) {
    await mkdir(join(root, "src/content"), { recursive: true })
    await writeFile(join(root, "src/content/home.json"), json)
  }
  await mkdir(join(root, "dist"))
  await writeFile(join(root, "dist/index.html"), "<h1>Site</h1>")
  /** @type {string[]} */
  const errors = []
  const { hooks } = basalteContent()
  const url = pathToFileURL(`${root}/`)
  hooks["astro:config:setup"]({ config: { root: url }, command: "build", updateConfig: () => {} })
  hooks["astro:config:done"]({ config: { adapter: adapter ? { name: adapter } : undefined } })
  await hooks["astro:build:done"]({
    dir: new URL("dist/", url),
    pages: [],
    logger: { info: () => {}, error: (/** @type {string} */ text) => errors.push(text) },
  })
  return { errors, files: await readdir(join(root, "dist")) }
}

test("un contenu illisible, absent ou un adaptateur : le site public part, et le journal dit pourquoi", async () => {
  for (const [given, reason] of /** @type {[{ json?: string, adapter?: string }, RegExp][]} */ ([
    [{ json: "{ // commentaire" }, /home\.json n'est pas du JSON valide/],
    [{}, /ENOENT/],
    [{ json: "{}", adapter: "@astrojs/vercel" }, /@astrojs\/vercel n'est pas pris en charge/],
  ])) {
    const { errors, files } = await endOfBuild(given)
    assert.equal(errors.length, 1)
    assert.match(errors[0] ?? "", reason)
    assert.deepEqual(files, ["index.html"])
  }
})

test("le contenu a son propre dossier", () => {
  assert.throws(() => basalteContent({ dir: "apps" }), /dossier `content`/)
  assert.doesNotThrow(() => basalteContent({ dir: "apps/site/src/content" }))
})
