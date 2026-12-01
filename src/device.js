// Connexion par appareil (RFC 8628) : la CLI demande un code, la personne le valide dans l'application, la CLI
// interroge au rythme annoncé et reçoit une clé d'API, une seule fois. Jamais une session.

import { spawn } from "node:child_process"

import { traceLine } from "./api.js"
import { BasalteError, EXIT } from "./errors.js"

const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code"
/** RFC 8628, 3.5 : `slow_down` allonge le rythme de 5 s. */
const SLOW_DOWN_STEP_S = 5
/** Pannes réseau de suite tolérées pendant l'attente, avant d'abandonner. */
const MAX_NETWORK_FAILURES = 5
const REQUEST_TIMEOUT_MS = 30_000

/**
 * @typedef {{ device_code: string, user_code: string, verification_uri: string, verification_uri_complete?: string,
 *   expires_in: number, interval?: number }} DeviceStart
 * @typedef {{ token: string, module: string, kind?: string, organizationId?: string, organizationName?: string }} DeviceGrant
 * @typedef {{ api: string, fetch?: typeof fetch, sleep?: (ms: number) => Promise<void>, now?: () => number,
 *   onCode: (start: DeviceStart) => void, userAgent?: string, trace?: (line: string) => void, personal?: boolean }} DeviceOptions
 * `personal` : demander un jeton personnel (toutes les organisations) au lieu de la clé d'un module.
 */

const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Un POST JSON vers `api` ; rend le statut, le corps lu en JSON (ou `undefined`) et `Retry-After`.
 * @param {DeviceOptions} options @param {string} path @param {Record<string, string>} body
 */
async function post(options, path, body) {
  const url = new URL(`${options.api.replace(/\/+$/, "")}${path}`)
  const startedAt = Date.now()
  /** @type {Response} */
  let response
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": options.userAgent ?? "basalte" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    options.trace?.(traceLine("POST", url, "réseau", startedAt))
    throw error
  }
  options.trace?.(traceLine("POST", url, response.status, startedAt))
  /** @type {any} */
  let json
  try {
    json = await response.json()
  } catch {
    json = undefined
  }
  return { status: response.status, json, retryAfter: Number(response.headers.get("retry-after")) || 0 }
}

/** @param {string} message @param {string} [remedy] */
const refused = (message, remedy = "Relance `basalte login`.") => new BasalteError("device_refused", message, { remedy, exit: EXIT.auth })

/** @param {unknown} value @returns {value is DeviceStart} */
function isStart(value) {
  const v = /** @type {Record<string, unknown>} */ (value)
  return Boolean(v) && typeof v.device_code === "string" && typeof v.user_code === "string" &&
    typeof v.verification_uri === "string" && typeof v.expires_in === "number"
}

/**
 * Déroule la connexion et rend la clé reçue. Les codes de sortie : 3 si la demande expire ou est refusée, 6 si l'API
 * ne répond pas.
 * @param {DeviceOptions} options
 * @returns {Promise<DeviceGrant>}
 */
export async function deviceLogin(options) {
  const sleep = options.sleep ?? wait
  const now = options.now ?? Date.now
  const network = (/** @type {string} */ what) =>
    new BasalteError("network", `L'API ne répond pas (${what}).`, { remedy: "Vérifie ta connexion, puis relance `basalte login`.", exit: EXIT.network })

  // `scope=personal` (RFC 8628, 3.1) : un jeton personnel ; sans, la clé d'un module (`login --module`).
  const body = options.personal ? { client_id: "basalte-cli", scope: "personal" } : { client_id: "basalte-cli" }
  const opened = await post(options, "/api/v1/device/code", body).catch(() => undefined)
  if (!opened) throw network("demande de code")
  if (opened.status === 429) throw new BasalteError("rate_limited", "Trop de demandes de code depuis ton adresse.", { remedy: `Réessaie dans ${opened.retryAfter || 60} s.`, exit: EXIT.network })
  if (opened.status !== 200 || !isStart(opened.json)) throw network(`demande de code, statut ${opened.status}`)
  const start = opened.json
  options.onCode(start)

  const deadline = now() + start.expires_in * 1000
  let interval = Math.max(1, start.interval ?? 5)
  let failures = 0
  while (now() < deadline) {
    await sleep(interval * 1000)
    const polled = await post(options, "/api/v1/device/token", { grant_type: GRANT_TYPE, device_code: start.device_code }).catch(() => undefined)
    if (!polled || polled.status >= 500) {
      if (++failures > MAX_NETWORK_FAILURES) throw network("attente de la validation")
      continue
    }
    failures = 0
    if (polled.status === 429) {
      interval = Math.max(interval, polled.retryAfter || interval + SLOW_DOWN_STEP_S)
      continue
    }
    const body = polled.json ?? {}
    if (polled.status === 200 && typeof body.access_token === "string") {
      const info = body.basalte ?? {}
      const text = (/** @type {unknown} */ value) => (typeof value === "string" && value ? value : undefined)
      const organizationId = text(info.organization_id)
      const organizationName = text(info.organization_name)
      const kind = text(info.kind)
      return {
        token: body.access_token,
        module: text(info.module) ?? "",
        ...(kind ? { kind } : {}),
        ...(organizationId ? { organizationId } : {}),
        ...(organizationName ? { organizationName } : {}),
      }
    }
    if (body.error === "authorization_pending") continue
    if (body.error === "slow_down") {
      interval += SLOW_DOWN_STEP_S
      continue
    }
    if (body.error === "access_denied")
      throw refused(typeof body.error_description === "string" ? body.error_description : "La connexion a été refusée dans l'application.")
    if (body.error === "expired_token") throw refused("Le code a expiré ou a déjà servi.")
    throw new BasalteError("device_error", `L'API a refusé la connexion (${typeof body.error === "string" ? body.error : `statut ${polled.status}`}).`, { remedy: "Relance `basalte login`.", exit: EXIT.refused })
  }
  throw refused("Le code a expiré avant d'être validé.")
}

/**
 * Révoque la clé qui appelle (`POST /api/v1/device/revoke`). Rend `revoked` (204), `invalid` (401 : déjà révoquée ou
 * inconnue), ou `unknown` : route absente, autre statut ou panne réseau, la clé reste peut-être active.
 * @param {{ api: string, token: string, fetch?: typeof fetch, userAgent?: string, trace?: (line: string) => void }} options
 * @returns {Promise<"revoked" | "invalid" | "unknown">}
 */
export async function revokeKey(options) {
  const url = new URL(`${options.api.replace(/\/+$/, "")}/api/v1/device/revoke`)
  const startedAt = Date.now()
  try {
    const response = await (options.fetch ?? fetch)(url, {
      method: "POST",
      headers: { authorization: `Bearer ${options.token}`, "user-agent": options.userAgent ?? "basalte" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    options.trace?.(traceLine("POST", url, response.status, startedAt))
    await response.body?.cancel()
    return response.status === 204 ? "revoked" : response.status === 401 ? "invalid" : "unknown"
  } catch {
    options.trace?.(traceLine("POST", url, "réseau", startedAt))
    return "unknown"
  }
}

/**
 * Ouvre l'adresse dans le navigateur, sans shell : l'adresse vient de l'API, elle ne passe jamais par un interpréteur.
 * Seules les adresses https (http pour localhost) s'ouvrent. Rend `false` si rien n'a été lancé.
 * @param {string} address
 */
export function openBrowser(address) {
  let url
  try {
    url = new URL(address)
  } catch {
    return false
  }
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  if (url.protocol !== "https:" && !local) return false
  const [command, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url.href]]
      : process.platform === "darwin"
        ? ["open", [url.href]]
        : ["xdg-open", [url.href]]
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true, shell: false })
    child.on("error", () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}
