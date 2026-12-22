// `@hgdc/cli/astro` : l'intégration qui rend un site Astro modifiable depuis l'Espace HGDC. Elle n'ajoute rien au site public. À la
// fin du build, elle écrit `_basalte/content.json` (les fichiers de contenu et leurs réglages) et construit une seconde
// fois le site dans `_basalte/site`, où chaque texte porte l'adresse de son champ (`marks.js`).

import { rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { buildEditable, commitOf, EDIT, EDIT_PREFIX, finishEditable, MANIFEST_VERSION, markPlugin, readContent } from "./build.js"

/**
 * @typedef {object} ContentOptions
 * @property {string} [dir] dossier des fichiers JSON de contenu, `src/content` par défaut ; un de ses dossiers s'appelle
 *   `content` ou `contenu`
 * @property {string[]} [locales] langues du site ; absentes : une seule langue
 * @property {string} [defaultLocale]
 * @property {Record<string, string>} [files] nom affiché de chaque fichier (`{ home: "Accueil" }`)
 * @property {import("./marks.js").Fields} [fields] réglages d'un champ, par adresse (`home#hero/title`, `*` pour un rang)
 * @property {{ dir: string, url: string }} [media] où ranger les images déposées dans l'Espace HGDC
 * @property {string} [app] adresse de l'Espace HGDC
 */

/** @param {ContentOptions} [options] */
export default function basalteContent(options = {}) {
  const app = options.app ?? "https://app.hgdc.ch"
  const fields = options.fields ?? {}
  const editing = process.env[EDIT] === "1"
  const folder = options.dir ?? "src/content"
  if (!folder.split("/").some((part) => part === "content" || part === "contenu"))
    throw new Error(`hgdc : le contenu va dans un dossier \`content\`, pas dans \`${folder}\`.`)
  let root = ""
  let dir = ""
  let adapter = ""
  return {
    name: "basalte",
    hooks: {
      /** @param {any} setup */
      "astro:config:setup": ({ config, command, updateConfig }) => {
        root = fileURLToPath(config.root)
        dir = join(root, folder)
        if (!editing || command !== "build") return
        updateConfig({
          // Le site public sert déjà ses fichiers de `public/` à la même adresse : ne pas les copier deux fois.
          publicDir: new URL(".basalte-sans-public/", config.root),
          build: { assetsPrefix: EDIT_PREFIX },
          vite: { plugins: [markPlugin(dir, fields)] },
        })
      },
      /** @param {any} done */
      "astro:config:done": ({ config }) => {
        adapter = config.adapter?.name ?? ""
      },
      /** @param {any} done */
      "astro:build:done": async ({ dir: output, pages, logger }) => {
        const out = fileURLToPath(output)
        if (editing) return await finishEditable(out, app)
        const target = join(out, "_basalte")
        try {
          // Un adaptateur vide son dossier de sortie à chaque build : le second emporterait le site public.
          if (adapter) throw new Error(`l'adaptateur ${adapter} n'est pas pris en charge, le site doit être statique.`)
          const files = await readContent(dir)
          await buildEditable(root, join(target, "site"))
          const manifest = {
            version: MANIFEST_VERSION,
            commit: commitOf(root),
            dir: folder,
            locales: options.locales ?? [],
            defaultLocale: options.defaultLocale ?? options.locales?.[0] ?? null,
            media: options.media ?? { dir: "public/images/contenu", url: "/images/contenu" },
            names: options.files ?? {},
            fields,
            app,
            pages: pages.map((/** @type {{ pathname: string }} */ page) => `/${page.pathname.replace(/\/$/, "")}`),
            files,
          }
          await writeFile(join(target, "content.json"), JSON.stringify(manifest))
          logger.info(`Contenu modifiable : ${Object.keys(files).length} fichiers, ${pages.length} pages.`)
        } catch (error) {
          // Le site public est bon : il part. Sans manifeste, l'Espace HGDC dit que la version modifiable manque.
          logger.error(`Version modifiable non construite : ${error instanceof Error ? error.message : error}`)
          await rm(target, { recursive: true, force: true })
        }
      },
    },
  }
}
