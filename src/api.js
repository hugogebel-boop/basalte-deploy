// Client HTTP des API par clé de Basalte (`createHttp`), et celui de l'API de build de Déploiements
// (`/api/v1/host/projects/:project/…`) qui s'en sert. Chaque appel a un délai ; un appel sans effet de bord (ou rejouable sans risque) est réessayé un nombre borné de fois.

import { BasalteError, EXIT } from "./errors.js"

export const DEFAULT_API = "https://actions.account.hgdc.ch"

/** Attente la plus longue qu'un `Retry-After` obtient avant un nouvel essai ; au-delà, la CLI rend la main. */
const MAX_RETRY_AFTER_S = 60

/**
 * Code de sortie d'un refus d'après son statut HTTP ; sans statut, l'API n'a pas répondu.
 * @param {number | undefined} status
 * @param {number} [retryAfter] secondes, d'après `Retry-After`
 */
function exitOf(status, retryAfter) {
  if (status === 429)
    return { exit: EXIT.network, remedy: `Limite de débit atteinte : réessaie dans ${retryAfter ?? "quelques"} s (Retry-After).` }
  if (status === undefined || status >= 500) return { exit: EXIT.network, remedy: "Réessaie dans un moment." }
  if (status === 401 || status === 403)
    return {
      exit: EXIT.auth,
      remedy:
        "Vérifie la clé et ses portées : BASALTE_TOKEN (BASALTE_MAIL_TOKEN, BASALTE_STATUS_TOKEN, BASALTE_ANALYTICS_TOKEN, BASALTE_DOCS_TOKEN pour mail, status, analytics et docs), ou reconnecte-toi : `basalte login`.",
    }
  if (status === 404)
    return {
      exit: EXIT.notFound,
      remedy: "Vérifie l'identifiant demandé (projet, déploiement, domaine, clé, e-mail, contact, campagne, webhook, moniteur, incident, site, doc, facture, contrat, fichier).",
    }
  return { exit: EXIT.refused, remedy: "Corrige la demande d'après le motif ci-dessus." }
}

/** Refus de l'API (problem+json) ou panne réseau, avec un message lisible. */
export class ApiError extends BasalteError {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, errors?: Record<string, string>, retryable?: boolean,
   *   retryAfter?: number }} [more]
   */
  constructor(message, more = {}) {
    super(more.code ?? (more.status ? `http_${more.status}` : "network"), message, exitOf(more.status, more.retryAfter))
    this.name = "ApiError"
    this.status = more.status
    this.errors = more.errors
    this.retryable = more.retryable ?? false
  }
}

/**
 * @typedef {"never" | "refused" | "always"} RetryPolicy
 * never : aucun nouvel essai. refused : seulement quand l'API dit qu'elle n'a rien fait (429).
 * always : aussi sur une panne réseau, un délai dépassé ou une erreur 5xx (appel rejouable sans risque).
 *
 * @typedef {{ method?: string, body?: BodyInit, json?: unknown, query?: Record<string, string | undefined>,
 *   headers?: Record<string, string>, timeoutMs?: number, retry?: RetryPolicy, raw?: boolean }} RequestOptions
 *
 * @typedef {{ api?: string, token: string, attempts?: number, sleep?: (ms: number) => Promise<void>,
 *   random?: () => number, fetch?: typeof fetch, userAgent?: string, timeoutMs?: number,
 *   trace?: (line: string) => void, organization?: string }} HttpOptions `trace` : reçoit une ligne par appel
 *   (`--debug`) ; `organization` : celle d'un jeton personnel, envoyée dans l'en-tête Basalte-Organization
 * @typedef {HttpOptions & { project: string }} ClientOptions
 */

const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * La ligne de `--debug` d'un appel. Le chemin seul : ni hôte, ni requête, ni en-tête, ni corps, donc jamais une clé.
 * @param {string} method
 * @param {URL} url
 * @param {number | string} status le statut HTTP, ou ce qui l'a remplacé (`réseau`, `délai`)
 * @param {number} startedAt
 * @param {number} [retries] nouveaux essais avant celui-ci
 */
export const traceLine = (method, url, status, startedAt, retries = 0) =>
  `${method} ${url.pathname} ${status} ${Date.now() - startedAt} ms${retries ? `, reprise ${retries}` : ""}`

/**
 * Lit un refus : problem+json si possible, sinon le statut seul. Jamais le corps brut en entier.
 * @param {Response} response
 */
export async function problemOf(response) {
  const text = await response.text().catch(() => "")
  /** @type {{ title?: unknown, detail?: unknown, type?: unknown, errors?: unknown, reason?: unknown }} */
  let body = {}
  try {
    body = JSON.parse(text)
  } catch {
    // Pas du JSON : un relais ou une page d'erreur.
  }
  const detail = typeof body.detail === "string" ? body.detail : typeof body.title === "string" ? body.title : ""
  const code = typeof body.type === "string" ? body.type.split("/").pop() : undefined
  /** @type {Record<string, string> | undefined} */
  let errors
  if (body.errors && typeof body.errors === "object") {
    errors = {}
    for (const [field, message] of Object.entries(body.errors)) errors[field] = String(message)
  }
  const lines = [`Refus de l'API (${response.status}${code ? `, ${code}` : ""}) : ${detail || response.statusText || "sans détail"}`]
  // Un refus du corps entier (« Donner soit `url`, soit `heartbeat` ») arrive sous le champ vide.
  for (const [field, message] of Object.entries(errors ?? {})) lines.push(`  - ${field || "corps"} : ${message}`)
  const retryAfter = retryAfterOf(response)
  return new ApiError(lines.join("\n"), {
    status: response.status,
    ...(retryAfter ? { retryAfter } : {}),
    ...(code ? { code } : {}),
    ...(errors ? { errors } : {}),
    retryable: response.status === 429 || response.status >= 500,
  })
}

/** Secondes de `Retry-After` (forme en secondes seulement), ou 0. @param {Response} response */
function retryAfterOf(response) {
  const seconds = Number(response.headers.get("retry-after"))
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0
}

/**
 * Un appel authentifié sous `base` (`/api/v1/mail`), avec délai et reprises bornées. Une réponse 2xx rend son JSON.
 * @param {HttpOptions & { base: string }} options
 */
export function createHttp(options) {
  const api = (options.api ?? DEFAULT_API).replace(/\/+$/, "")
  const attempts = options.attempts ?? 4
  const sleep = options.sleep ?? wait
  const random = options.random ?? Math.random
  const doFetch = options.fetch ?? fetch
  const base = `${api}${options.base}`

  /**
   * @param {string} path
   * @param {RequestOptions} [request]
   * @returns {Promise<any>}
   */
  async function call(path, request = {}) {
    const retry = request.retry ?? "always"
    const url = new URL(base + path)
    for (const [key, value] of Object.entries(request.query ?? {})) if (value !== undefined) url.searchParams.set(key, value)
    /** @type {Record<string, string>} */
    const headers = { ...request.headers, authorization: `Bearer ${options.token}`, "user-agent": options.userAgent ?? "basalte-deploy" }
    if (options.organization) headers["basalte-organization"] = options.organization
    let body = request.body
    if (request.json !== undefined) {
      headers["content-type"] = "application/json"
      body = JSON.stringify(request.json)
    } else if (body !== undefined) headers["content-type"] = "application/octet-stream"

    const method = request.method ?? "GET"
    for (let attempt = 1; ; attempt++) {
      const last = attempt >= attempts
      const startedAt = Date.now()
      /** @type {Response} */
      let response
      try {
        response = await doFetch(url, {
          method,
          headers,
          ...(body === undefined ? {} : { body }),
          signal: AbortSignal.timeout(options.timeoutMs ?? request.timeoutMs ?? 60_000),
        })
        options.trace?.(traceLine(method, url, response.status, startedAt, attempt - 1))
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError"
        options.trace?.(traceLine(method, url, timedOut ? "délai" : "réseau", startedAt, attempt - 1))
        const reason = timedOut ? "délai dépassé" : error instanceof Error ? error.message : String(error)
        if (retry === "always" && !last) {
          await sleep(backoff(attempt, random))
          continue
        }
        throw new ApiError(`L'API ne répond pas (${method} ${url.pathname}) : ${reason}.`, {
          retryable: true,
        })
      }
      // 204 : un geste sans réponse (écritures de Facturation).
      if (response.ok) return request.raw ? response : response.status === 204 ? null : await response.json()
      const problem = await problemOf(response)
      const retryAfter = retryAfterOf(response)
      const again =
        response.status === 429
          ? retry !== "never" && retryAfter <= MAX_RETRY_AFTER_S
          : response.status >= 500 && retry === "always"
      if (!again || last) throw problem
      // `Retry-After` est un minimum : le hasard s'ajoute au-delà, jamais en deçà.
      await sleep(Math.max(retryAfter * 1000, backoff(attempt, random)))
    }
  }
  return call
}

/** @param {ClientOptions} options */
export function createClient(options) {
  const call = createHttp({ ...options, base: `/api/v1/host/projects/${encodeURIComponent(options.project)}` })
  return {
    settings: () => call(""),
    /** @param {string} target */
    env: (target) => call("/env", { query: { target } }),
    /** @param {string[]} files */
    missing: (files) => call("/files/missing", { method: "POST", json: { files } }),
    /** @param {string} sha @param {Uint8Array} bytes */
    upload: (sha, bytes) =>
      call(`/files/${sha}`, { method: "PUT", body: /** @type {BodyInit} */ (bytes), timeoutMs: 180_000 }),
    /** @param {unknown} body */
    create: (body) => call("/deployments", { method: "POST", json: body, timeoutMs: 180_000, retry: "refused" }),
    /** @param {string} id */
    state: (id) => call(`/deployments/${encodeURIComponent(id)}`),
    /** @param {string} id @param {boolean} follow @returns {Promise<Response>} */
    logs: (id, follow) =>
      call(`/deployments/${encodeURIComponent(id)}/logs`, {
        query: { follow: follow ? "1" : "0" },
        timeoutMs: 11 * 60_000,
        raw: true,
      }),
    /** @param {unknown} body */
    openBuild: (body) => call("/builds", { method: "POST", json: body, retry: "refused" }),
    /** @param {string} build @param {string[]} lines */
    buildLines: (build, lines) =>
      call(`/builds/${encodeURIComponent(build)}/logs`, { method: "POST", json: { lines }, retry: "refused" }),
    /** @param {string} build @param {{ message?: string, canceled?: boolean }} body */
    failBuild: (build, body) => call(`/builds/${encodeURIComponent(build)}/fail`, { method: "POST", json: body }),
    // Gestion du projet (`basalte deployments`, `env`, `logs`). Un retour arrière ou un retrait rejoué après une
    // panne ferait un second changement : seul un 429 se rejoue. Poser une variable ou promouvoir donne le même état.
    /** @param {Record<string, string | undefined>} query */
    deployments: (query) => call("/deployments", { query }),
    /** @param {string} id */
    promote: (id) => call(`/deployments/${encodeURIComponent(id)}/promote`, { method: "POST" }),
    /** @param {{ deployment?: string }} body */
    rollback: (body) => call("/rollback", { method: "POST", json: body, retry: "refused" }),
    envVars: () => call("/env/vars"),
    /** @param {unknown} body */
    setEnv: (body) => call("/env", { method: "POST", json: body }),
    /** @param {string} id */
    removeEnv: (id) => call(`/env/${encodeURIComponent(id)}`, { method: "DELETE", retry: "refused" }),
    envAudit: () => call("/env/audit"),
    // La valeur d'une variable (équipe HGDC seulement) : chaque lecture entre au journal du coffre, seul un 429 se rejoue.
    /** @param {string} id */
    revealEnv: (id) => call(`/env/${encodeURIComponent(id)}/reveal`, { method: "POST", retry: "refused" }),
    // Domaines : `:domain` est l'identifiant ou le nom. Changer la cible ou vérifier donne le même état, rejoué sans
    // risque ; un ajout ou un retrait rejoué après une panne échouerait (déjà pris, introuvable) : seul un 429 se rejoue.
    domains: () => call("/domains"),
    /** @param {string} domain */
    domain: (domain) => call(`/domains/${encodeURIComponent(domain)}`),
    /** @param {unknown} body */
    addDomain: (body) => call("/domains", { method: "POST", json: body, retry: "refused" }),
    /** @param {string} domain @param {unknown} body */
    changeDomain: (domain, body) => call(`/domains/${encodeURIComponent(domain)}`, { method: "PATCH", json: body }),
    /** @param {string} domain */
    removeDomain: (domain) => call(`/domains/${encodeURIComponent(domain)}`, { method: "DELETE", retry: "refused" }),
    /** @param {string} domain */
    checkDomain: (domain) => call(`/domains/${encodeURIComponent(domain)}/check`, { method: "POST" }),
    // Le projet lui-même : changer ses réglages donne le même état ; le supprimer ne se rejoue qu'après un 429.
    /** @param {unknown} body */
    updateProject: (body) => call("", { method: "PATCH", json: body }),
    /** @param {string} confirm le slug du projet */
    removeProject: (confirm) => call("", { method: "DELETE", query: { confirm }, retry: "refused" }),
    // Gestes sur un déploiement : un second redéploiement ferait un second build, seul un 429 se rejoue.
    rollbackTargets: () => call("/rollback-targets"),
    /** @param {string} id */
    cancel: (id) => call(`/deployments/${encodeURIComponent(id)}/cancel`, { method: "POST", retry: "refused" }),
    /** @param {string} id */
    redeploy: (id) => call(`/deployments/${encodeURIComponent(id)}/redeploy`, { method: "POST", retry: "refused" }),
    /** @param {string} id */
    removeDeployment: (id) => call(`/deployments/${encodeURIComponent(id)}`, { method: "DELETE", retry: "refused" }),
  }
}

/** @typedef {ReturnType<typeof createClient>} Client */

/** Plafond de l'attente avant le nouvel essai n : 1 s, 2 s, 4 s… 15 s au plus. */
export const backoffCap = (/** @type {number} */ attempt) => Math.min(1000 * 2 ** (attempt - 1), 15_000)

/**
 * Attente avant le nouvel essai n, tirée au hasard entre 0 et son plafond (« full jitter ») : des clients coupés
 * ensemble ne reviennent pas ensemble.
 * @param {number} attempt
 * @param {() => number} [random] dans [0, 1)
 */
export const backoff = (attempt, random = Math.random) => Math.floor(random() * backoffCap(attempt))
