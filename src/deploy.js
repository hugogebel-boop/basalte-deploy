// Un déploiement de bout en bout : réglages et variables, build ouvert dans Déploiements, `vercel build`, fichiers
// manquants envoyés, création du déploiement, journal suivi jusqu'à l'état final.

import { runBuild } from "./build.js"
import { openToEditor } from "./content/frame.js"
import { contentOf, manifest, outputFiles } from "./files.js"
import { follow, linePusher } from "./logs.js"

/** @typedef {import("./api.js").Client} Client */

/**
 * @typedef {{ branch?: string, commitSha?: string, commitMessage?: string, runUrl?: string }} Meta
 * @typedef {{ client: Client, root: string, production: boolean, meta: Meta,
 *   print: (line: string) => void, mask?: (value: string) => void,
 *   build?: typeof runBuild, uploads?: number, deadlineMs?: number }} DeployOptions
 */

/**
 * Envoie `items` par `worker`, `limit` à la fois. À la première erreur, plus aucune file ne prend d'élément ; les envois
 * en cours finissent, puis la première erreur remonte. Exportée pour les tests.
 * @template T
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<void>} worker
 */
export async function pool(items, limit, worker) {
  let next = 0
  /** @type {{ error: unknown } | undefined} */
  let failed
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    try {
      while (!failed && next < items.length) await worker(/** @type {T} */ (items[next++]))
    } catch (error) {
      failed ??= { error }
    }
  })
  await Promise.all(lanes)
  if (failed) throw failed.error
}

/**
 * Fichiers que Déploiements n'a pas encore, envoyés. Rend le nombre envoyé.
 * @param {Client} client
 * @param {import("./files.js").Entry[]} entries
 * @param {number} [uploads]
 */
export async function uploadMissing(client, entries, uploads = 6) {
  /** @type {Map<string, import("./files.js").Entry>} */
  const bySha = new Map(entries.map((entry) => [entry.sha, entry]))
  const { missing } = /** @type {{ missing: string[] }} */ (await client.missing([...bySha.keys()]))
  await pool(missing, uploads, async (sha) => {
    const entry = bySha.get(sha)
    if (!entry) throw new Error(`L'API demande un fichier inconnu : ${sha}`)
    await client.upload(sha, await contentOf(entry))
  })
  return missing.length
}

/**
 * @param {DeployOptions} options
 * @returns {Promise<{ id: string, url: string, status: string, ok: boolean }>}
 */
export async function deploy(options) {
  const { client, print } = options
  const target = options.production ? "production" : "preview"
  const settings = await client.settings()
  print(`Projet ${settings.name} (${settings.framework ?? "sans framework"}), cible ${target}.`)
  const opened = /** @type {{ id: string, url: string, sensitiveKeys: string[] }} */ (
    await client.openBuild({ target, ...options.meta })
  )
  print(`Build ${opened.id} : ${opened.url}`)

  // Une fois le déploiement créé, le build lui appartient : son état final vient de Déploiements, plus d'ici.
  let created = false
  /** @type {(error: unknown, canceled?: boolean) => Promise<never>} */
  const fail = async (error, canceled = false) => {
    const message = error instanceof Error ? error.message : String(error)
    if (!created)
      await client.failBuild(opened.id, { message: message.slice(0, 2000), canceled }).catch(() => undefined)
    throw error
  }
  const onSignal = () => {
    void fail(new Error("Build annulé."), true).catch(() => process.exit(130))
  }
  process.once("SIGINT", onSignal)
  process.once("SIGTERM", onSignal)
  try {
    const { env } = /** @type {{ env: Record<string, string> }} */ (await client.env(target))
    for (const key of opened.sensitiveKeys) {
      const value = env[key]
      if (value && options.mask) for (const part of value.split(/\r?\n/)) if (part.trim().length >= 4) options.mask(part.trim())
    }
    const pusher = linePusher(client, opened.id, { warn: print })
    let code
    try {
      code = await (options.build ?? runBuild)({
        root: options.root,
        settings,
        production: options.production,
        env,
        onLine: (line) => {
          print(line)
          pusher.push(line)
        },
      })
    } finally {
      await pusher.close()
    }
    if (code !== 0) throw new Error(`Le build a échoué (code ${code}).`)

    if (await openToEditor(options.root)) print("Contenu modifiable depuis l'Espace HGDC.")
    const entries = await manifest(options.root, await outputFiles(options.root))
    const sent = await uploadMissing(client, entries, options.uploads)
    print(`${entries.length} fichier(s), ${sent} envoyé(s), les autres déjà connus.`)
    const { runUrl: _run, ...meta } = options.meta
    const deployment = await client.create({
      target,
      files: entries.map(({ file, sha, size, mode }) => ({ file, sha, size, mode })),
      meta,
      build: opened.id,
    })
    created = true
    print(`Déploiement ${deployment.id} créé : ${deployment.url}`)
    const state = await follow(client, deployment.id, {
      print,
      ...(options.deadlineMs ? { deadlineMs: options.deadlineMs } : {}),
    })
    const ok = state.status === "ready"
    print(ok ? `Prêt : ${state.url}` : `Fini en ${state.status} : ${state.errorMessage ?? "sans message"}`)
    return { id: state.id, url: state.url, status: state.status, ok }
  } catch (error) {
    return await fail(error)
  } finally {
    process.off("SIGINT", onSignal)
    process.off("SIGTERM", onSignal)
  }
}
