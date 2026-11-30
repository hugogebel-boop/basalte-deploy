// Le serveur MCP de `basalte mcp` : JSON-RPC 2.0 en stdio, un message par ligne, écrit à la main (aucune dépendance).
// Ses outils sortent du registre : une commande exposée devient un outil, son schéma d'entrée sort de ses options, et
// l'appel passe par `parse` puis `run` de la commande, en JSON. Aucune logique de commande ici.

import { createInterface } from "node:readline"
import { Readable } from "node:stream"

import { COMMON } from "./command.js"
import { usageError } from "./errors.js"
import { Output } from "./output.js"

/*
 * Révisions servies, comme le serveur HTTP de basalte (`internal/core/src/api/mcp.ts`) :
 * - 2026-07-28 (« moderne ») : pas de poignée de main ; chaque requête porte sa version et les capacités du client dans
 *   `_meta`, `server/discover` décrit le serveur, une version inconnue rend -32022 ;
 * - 2025-11-25 et avant (« anciennes ») : `initialize` négocie la version ; une version inconnue reçoit la plus récente.
 */
export const MODERN_VERSIONS = ["2026-07-28"]
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"]
const META_VERSION = "io.modelcontextprotocol/protocolVersion"
const META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities"
const META_SERVER = "io.modelcontextprotocol/serverInfo"
/** La liste des outils ne change pas tant que le serveur tourne : le client peut la garder 5 minutes. */
const LIST_TTL_MS = 300_000

/** Codes d'erreur JSON-RPC 2.0, et celui de MCP 2026-07-28 pour une version non servie. */
const RPC = { parseError: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internalError: -32603, unsupportedVersion: -32022 }

/** Au-delà, le début du texte d'un outil est coupé : la fin d'un journal est ce qui compte. */
const MAX_TEXT = 50_000

const INSTRUCTIONS = [
  "Outils de Basalte (Déploiements, E-mails, Surveillance), un par commande de la CLI basalte ;",
  "chacun rend le JSON de `basalte <commande> --json`. La clé vient de l'environnement du serveur",
  "(BASALTE_TOKEN, BASALTE_MAIL_TOKEN, BASALTE_STATUS_TOKEN) ou de `basalte login`, jamais d'un outil.",
  "Commence par projects_list ou whoami.",
].join(" ")

/** Ce que l'outil change, pour le client : rien, quelque chose, ou ce qui ne se rattrape pas. */
const ANNOTATIONS = {
  read: { readOnlyHint: true },
  write: { readOnlyHint: false, destructiveHint: false },
  destructive: { readOnlyHint: false, destructiveHint: true },
}

/** @typedef {import("./command.js").Command} Command */
/** @typedef {string | number} Id */

/** `status monitors list` → `status_monitors_list`. @param {Command} command */
export const toolName = (command) => command.name.replaceAll(" ", "_")

/** Options d'une commande offertes à l'outil : ni --json ni --help, ni celles marquées `mcp: false`. @param {Command} command */
const toolOptions = (command) => Object.entries(command.options).filter(([name, spec]) => !(name in COMMON) && spec.mcp !== false)

/** La description MCP d'une commande. @param {Command} command */
export function toolOf(command) {
  /** @type {Record<string, unknown>} */
  const properties = {}
  for (const arg of command.args) properties[arg.name] = { type: "string", description: arg.description }
  for (const [name, spec] of toolOptions(command)) {
    const description = spec.env ? `${spec.description} (sinon ${spec.env})` : spec.description
    properties[name] = spec.multiple ? { type: "array", items: { type: "string" }, description } : { type: spec.type, description }
  }
  const required = command.args.map((arg) => arg.name)
  return {
    name: toolName(command),
    description: command.summary,
    inputSchema: { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false },
    annotations: ANNOTATIONS[command.effect],
  }
}

/**
 * Les arguments d'un outil en ligne de commande, que `parse` validera comme ceux d'un terminal. Options en
 * `--nom=valeur`, arguments positionnels après `--` : une valeur qui commence par un tiret reste une valeur.
 * @param {Command} command
 * @param {Record<string, unknown>} input
 */
export function argvOf(command, input) {
  const remedy = `Relis le schéma de l'outil ${toolName(command)} (tools/list).`
  const specs = new Map(toolOptions(command))
  const positional = new Set(command.args.map((arg) => arg.name))
  /** @type {string[]} */
  const flags = []
  for (const [name, value] of Object.entries(input)) {
    const spec = specs.get(name)
    const wrongType = () => usageError(`Type faux pour ${name}.`, remedy)
    if (positional.has(name)) {
      if (typeof value !== "string") throw wrongType()
    } else if (!spec) throw usageError(`Argument inconnu : ${name}.`, remedy)
    else if (spec.type === "boolean") {
      if (typeof value !== "boolean") throw wrongType()
      if (value) flags.push(`--${name}`)
    } else {
      const items = spec.multiple ? value : [value]
      if (!Array.isArray(items) || !items.every((item) => typeof item === "string")) throw wrongType()
      for (const item of items) flags.push(`--${name}=${item}`)
    }
  }
  const args = command.args.flatMap((arg) => (typeof input[arg.name] === "string" ? [/** @type {string} */ (input[arg.name])] : []))
  return command.args.length ? [...flags, "--", ...args] : flags
}

const clip = (/** @type {string} */ text) =>
  text.length <= MAX_TEXT ? text : `[${text.length - MAX_TEXT} caractères du début coupés]\n${text.slice(-MAX_TEXT)}`

/**
 * Lance la commande comme `basalte <commande> --json`, sans entrée standard ni terminal : une confirmation ou une
 * valeur lue au clavier est refusée. Le JSON écrit devient le texte de l'outil ; `{ ok: false }` donne `isError`.
 * @param {Command} command
 * @param {Record<string, unknown>} input
 * @param {{ env: NodeJS.ProcessEnv, cwd: string, stderr: import("./output.js").Stream }} host
 */
export async function callTool(command, input, host) {
  let text = ""
  const output = new Output({ json: true, stdout: { write: (chunk) => (text += chunk) }, stderr: host.stderr, env: host.env })
  try {
    await command.run({ env: host.env, cwd: host.cwd, stdin: Readable.from([]), output }, command.parse(argvOf(command, input)))
  } catch (error) {
    output.error(error)
  }
  const lines = text.trim().split("\n")
  const failed = /** @type {{ ok?: boolean }} */ (JSON.parse(lines.at(-1) || "{}")).ok === false
  return { content: [{ type: "text", text: clip(text.trim()) }], ...(failed ? { isError: true } : {}) }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value)

/** @param {Id | null} id @param {number} code @param {string} message @param {unknown} [data] */
const rpcError = (id, code, message, data) => ({ jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } })

/**
 * La réponse à une ligne reçue, ou `null` (notification, réponse du client).
 * @param {string} line
 * @param {{ tools: Command[], version: string, host: Parameters<typeof callTool>[2] }} server
 */
export async function handle(line, server) {
  /** @type {unknown} */
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return rpcError(null, RPC.parseError, "Message JSON illisible.")
  }
  if (Array.isArray(message)) return rpcError(null, RPC.invalidRequest, "Les lots JSON-RPC ne sont pas acceptés.")
  if (!isObject(message) || message.jsonrpc !== "2.0") return rpcError(null, RPC.invalidRequest, "Requête JSON-RPC invalide.")
  const { id, method } = message
  if (method === undefined || !("id" in message)) return null
  if (typeof id !== "string" && (typeof id !== "number" || !Number.isFinite(id)))
    return rpcError(null, RPC.invalidRequest, "id doit être une chaîne ou un nombre.")
  const params = message.params ?? {}
  if (!isObject(params)) return rpcError(id, RPC.invalidParams, "params doit être un objet.")
  const meta = isObject(params._meta) ? params._meta : {}
  const requested = meta[META_VERSION]
  const modern = requested !== undefined
  if (modern) {
    if (!MODERN_VERSIONS.includes(String(requested)))
      return rpcError(id, RPC.unsupportedVersion, "Version du protocole non prise en charge.", { supported: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], requested })
    if (!isObject(meta[META_CAPABILITIES])) return rpcError(id, RPC.invalidParams, `_meta["${META_CAPABILITIES}"] est requis.`)
  }
  const serverInfo = { name: "basalte", version: server.version }
  const result = (/** @type {Record<string, unknown>} */ value) => ({
    jsonrpc: "2.0",
    id,
    result: modern ? { ...value, resultType: "complete", _meta: { [META_SERVER]: serverInfo } } : value,
  })
  const cached = modern ? { ttlMs: LIST_TTL_MS, cacheScope: "public" } : {}

  switch (method) {
    case "initialize": {
      const asked = String(params.protocolVersion)
      return result({
        protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo,
        instructions: INSTRUCTIONS,
      })
    }
    case "server/discover":
      return result({ supportedVersions: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...cached })
    case "ping":
      return result({})
    case "tools/list":
      return result({ tools: server.tools.map(toolOf), ...cached })
    case "tools/call": {
      const command = server.tools.find((tool) => toolName(tool) === params.name)
      if (!command) return rpcError(id, RPC.invalidParams, `Outil inconnu : ${String(params.name).slice(0, 64)}.`)
      const input = params.arguments ?? {}
      if (!isObject(input)) return rpcError(id, RPC.invalidParams, "params.arguments doit être un objet.")
      return result(await callTool(command, input, server.host))
    }
    default:
      return rpcError(id, RPC.methodNotFound, `Méthode inconnue : ${String(method).slice(0, 64)}.`)
  }
}

/**
 * Lit les messages ligne à ligne jusqu'à la fin de l'entrée, répond sur `output` (rien d'autre n'y écrit), et attend
 * les appels en cours avant de rendre la main.
 * @param {NodeJS.ReadableStream} input
 * @param {{ write: (text: string) => unknown }} output
 * @param {Parameters<typeof handle>[1]} server
 */
export async function serve(input, output, server) {
  /** @type {Set<Promise<void>>} */
  const pending = new Set()
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue
    const reply = handle(line, server)
      .catch((error) => rpcError(null, RPC.internalError, `Erreur interne : ${error instanceof Error ? error.message : String(error)}`))
      .then((response) => {
        if (response) output.write(`${JSON.stringify(response)}\n`)
      })
    pending.add(reply)
    void reply.finally(() => pending.delete(reply))
  }
  await Promise.all(pending)
}
