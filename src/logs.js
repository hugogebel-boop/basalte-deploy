// Journaux : les lignes du build envoyées à Déploiements par lots, puis le journal du déploiement suivi jusqu'à l'état
// final. Le suivi (`follow=1`) se coupe au bout de 9 minutes côté serveur : il reprend, sans réafficher une ligne vue.

/** @typedef {import("./api.js").Client} Client */

const MAX_LINE = 4000
const MAX_BATCH = 1000

/**
 * Lignes du build vers `…/builds/:build/logs`, toutes les `everyMs`. Un envoi raté est gardé pour le suivant :
 * le journal de Déploiements ne fait jamais échouer le build.
 * @param {Client} client
 * @param {string} build
 * @param {{ everyMs?: number, warn?: (message: string) => void }} [options]
 */
export function linePusher(client, build, options = {}) {
  /** @type {string[]} */
  const queue = []
  let sending = Promise.resolve()
  let warned = false
  const flushOnce = async () => {
    while (queue.length) {
      const batch = queue.slice(0, MAX_BATCH)
      try {
        await client.buildLines(build, batch)
      } catch (error) {
        if (!warned) options.warn?.(`Journal du build non envoyé à Déploiements : ${String(error)}`)
        warned = true
        return
      }
      queue.splice(0, batch.length)
    }
  }
  const flush = () => (sending = sending.then(flushOnce))
  const timer = setInterval(flush, options.everyMs ?? 2000)
  timer.unref()
  return {
    /** @param {string} line */
    push: (line) => {
      queue.push(line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line)
    },
    /** Dernier envoi, puis arrêt. */
    close: async () => {
      clearInterval(timer)
      await flush()
    },
  }
}

/**
 * @typedef {{ id: string, url: string, status: string, done: boolean, errorMessage: string | null }} State
 * @typedef {{ type: "log", id: string, text: string, level: string, stream?: string | null } | ({ type: "state" } & State)} Event
 */

/**
 * Lit un flux NDJSON ligne à ligne.
 * @param {ReadableStream<Uint8Array>} body
 * @returns {AsyncGenerator<Event>}
 */
export async function* ndjson(body) {
  const decoder = new TextDecoder()
  let pending = ""
  for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (body)) {
    pending += decoder.decode(chunk, { stream: true })
    const lines = pending.split("\n")
    pending = lines.pop() ?? ""
    for (const line of lines) if (line.trim()) yield JSON.parse(line)
  }
  if (pending.trim()) yield JSON.parse(pending)
}

/**
 * Suit le journal jusqu'à l'état final, `deadlineMs` au plus. Rend l'état final.
 * @param {Client} client
 * @param {string} deployment
 * @param {{ print: (line: string, event: Event) => void, all?: boolean, deadlineMs?: number, now?: () => number,
 *   sleep?: (ms: number) => Promise<void> }} options `all` : les lignes du build (`ci`) aussi
 * @returns {Promise<State>}
 */
export async function follow(client, deployment, options) {
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const end = now() + (options.deadlineMs ?? 30 * 60_000)
  /** @type {Set<string>} */
  const seen = new Set()
  while (now() < end) {
    try {
      const response = await client.logs(deployment, true)
      if (!response.body) throw new Error("journal sans corps")
      for await (const event of ndjson(response.body)) {
        if (event.type === "state") return event
        if (seen.has(event.id)) continue
        seen.add(event.id)
        // Pendant un déploiement, les lignes du build (`ci`) ont déjà été affichées.
        if (options.all || event.stream !== "ci") options.print(event.text, event)
      }
    } catch (error) {
      // Un refus net (clé révoquée, déploiement introuvable) arrête le suivi ; une coupure le reprend.
      if (error instanceof Error && "retryable" in error && error.retryable === false) throw error
    }
    // Flux fermé sans état final : coupé par le serveur ou le réseau. L'état dit s'il est fini entre-temps.
    const state = /** @type {State} */ (await client.state(deployment))
    if (state.done) return state
    await sleep(1000)
  }
  throw new Error(`Le déploiement ${deployment} n'a pas fini dans le délai : suis-le dans la console.`)
}
