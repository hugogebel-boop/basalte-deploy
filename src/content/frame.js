// La version modifiable s'affiche dans l'Espace HGDC, dans un cadre. Un site bien réglé refuse d'être encadré
// (`frame-ancestors 'self'`) et borne ses scripts : ses en-têtes valent aussi pour `/_basalte`, et l'éditeur resterait
// vide. Au déploiement, une route de plus les remplace pour ce seul dossier. Le site public garde les siens.
// `content.json` part avec le déploiement, où l'Espace HGDC le lit dans ses fichiers, mais ne se sert à personne : il porte tout le
// contenu, champs cachés et textes pas encore affichés compris.

import { access, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { OUTPUT } from "../files.js"

export const APP = "https://app.hgdc.ch"

/**
 * @param {string} root dossier qui contient `.vercel/output`
 * @returns {Promise<boolean>} `false` : ce site n'a pas de version modifiable
 */
export async function openToEditor(root) {
  const file = join(root, OUTPUT, "config.json")
  const manifest = join(root, OUTPUT, "static", "_basalte", "content.json")
  const isEditable = await access(manifest).then(
    () => true,
    () => false,
  )
  if (!isEditable) return false
  const config = JSON.parse(await readFile(file, "utf8"))
  const { app = APP } = JSON.parse(await readFile(manifest, "utf8"))
  /** @type {{ handle?: string, src?: string, dest?: string, headers?: Record<string, string>, continue?: boolean }[]} */
  const routes = config.routes ?? []
  const firstHandle = routes.findIndex((route) => route.handle !== undefined)
  // La dernière avant les fichiers : l'en-tête posé en dernier l'emporte. `frame-ancestors` prime sur `X-Frame-Options`.
  routes.splice(firstHandle === -1 ? routes.length : firstHandle, 0, {
    src: "^/_basalte(?:/.*)?$",
    headers: { "content-security-policy": `frame-ancestors ${app}`, "x-robots-tag": "noindex" },
    continue: true,
  }, { src: "^/_basalte/content\\.json$", dest: "/_basalte/introuvable" })
  await writeFile(file, JSON.stringify({ ...config, routes }))
  return true
}
