// Une fausse API (build de Déploiements, E-mails, Surveillance, Statistiques, Documentation, organisation), en vrai serveur HTTP local : les tests passent par le même `fetch` que l'outil.

import { createHash } from "node:crypto"
import { createServer } from "node:http"

import { hostAnswer } from "./fake-host.js"
import { orgAnswer } from "./fake-org.js"
import { productAnswer } from "./fake-products.js"

const ENV_VAR = { id: "env_1", key: "API_KEY", targets: ["production", "preview"], type: "sensitive", comment: null, updatedAt: 1 }

/**
 * @typedef {{ method: string, path: string, project: string | undefined, query: URLSearchParams,
 *   auth: string | undefined, body: Buffer, idempotency?: string }} Seen `project` : celui de l'adresse, s'il y en a un
 * @typedef {(req: Seen) => { status?: number, json?: unknown, headers?: Record<string, string>, ndjson?: unknown[], bytes?: Buffer } | undefined} Override
 */

/** @param {{ known?: string[], override?: Override, logs?: unknown[][] }} [options] */
export async function fakeApi(options = {}) {
  /** @type {Seen[]} */
  const calls = []
  const stored = new Set(options.known ?? [])
  /** @type {unknown} */
  let created
  let logRound = 0
  const server = createServer((req, res) => {
    /** @type {Buffer[]} */
    const chunks = []
    req.on("data", (chunk) => chunks.push(chunk))
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://local")
      const path = url.pathname.replace(/^\/api\/v1\/host\/projects\/[^/]+/, "")
      const idempotency = req.headers["idempotency-key"]
      const seen = {
        method: req.method ?? "GET",
        path,
        project: /^\/api\/v1\/host\/projects\/([^/]+)/.exec(url.pathname)?.[1],
        query: url.searchParams,
        auth: req.headers.authorization,
        body: Buffer.concat(chunks),
        ...(typeof idempotency === "string" ? { idempotency } : {}),
      }
      calls.push(seen)
      /** @param {number} status @param {unknown} body @param {Record<string, string>} [headers] */
      const send = (status, body, headers = {}) => {
        const type = status >= 400 ? "application/problem+json" : "application/json"
        res.writeHead(status, { "content-type": type, ...headers })
        res.end(JSON.stringify(body))
      }
      const forced = options.override?.(seen)
      if (forced?.ndjson) {
        res.writeHead(200, { "content-type": "application/x-ndjson" })
        res.end(forced.ndjson.map((line) => JSON.stringify(line)).join("\n") + "\n")
        return
      }
      /** @param {{ status?: number, bytes: Buffer, headers?: Record<string, string> }} answer */
      const sendBytes = (answer) => {
        res.writeHead(answer.status ?? 200, answer.headers ?? {})
        res.end(answer.bytes)
      }
      if (forced?.bytes) return sendBytes({ ...forced, bytes: forced.bytes })
      if (forced) return send(forced.status ?? 200, forced.json ?? {}, forced.headers)
      if (seen.auth !== "Bearer test-key") return send(401, { type: "https://hgdc.ch/problems/authentication_required", title: "Clé refusée", status: 401, detail: "Clé inconnue." })
      if (path === "/api/v1/device/revoke" && seen.method === "POST") {
        res.writeHead(204)
        res.end()
        return
      }
      const state = { id: "dpl_1", url: "https://site.hgdc.cloud", target: "preview", status: "ready", done: true, createdAt: 1, readyAt: 2, errorMessage: null }
      if (path === "" && seen.method === "GET")
        return send(200, { id: "prj_1", name: "site", slug: "site", framework: null, rootDirectory: null, installCommand: null, buildCommand: null, outputDirectory: null, nodeVersion: "24.x", productionBranch: "main" })
      if (path === "/deployments" && seen.method === "GET")
        return send(200, { data: [{ ...state, target: "production", production: true, branch: "main", commitSha: null }], has_more: true, next_cursor: "c2" })
      if ((path === "/deployments/dpl_1/promote" || path === "/rollback") && seen.method === "POST") return send(200, { ...state, target: "production" })
      if (path === "/env/vars") return send(200, { data: [ENV_VAR] })
      if (path === "/env" && seen.method === "POST") {
        const { value: _value, ...body } = JSON.parse(seen.body.toString())
        return send(200, { ...ENV_VAR, type: "plain", comment: null, ...body, id: "env_2" })
      }
      if (path === "/env/env_1" && seen.method === "DELETE") return send(200, ENV_VAR)
      if (path === "/env") return send(200, { target: url.searchParams.get("target"), env: { PUBLIC_A: "a", SECRET_B: "secret-value" } })
      if (path === "/builds" && seen.method === "POST") return send(200, { id: "bld_1", url: "https://app.hgdc.ch/o/x/host/bld_1", sensitiveKeys: ["SECRET_B"] })
      if (path.startsWith("/builds/bld_1/")) return send(200, { ok: true })
      if (path === "/files/missing") {
        const { files } = JSON.parse(seen.body.toString())
        return send(200, { missing: files.filter((/** @type {string} */ sha) => !stored.has(sha)) })
      }
      if (path.startsWith("/files/") && seen.method === "PUT") {
        const sha = path.slice("/files/".length)
        if (createHash("sha1").update(seen.body).digest("hex") !== sha)
          return send(422, { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Le contenu ne correspond pas à l'empreinte annoncée.", errors: { sha: "Recalcule le SHA-1 du fichier envoyé." } })
        stored.add(sha)
        return send(200, { sha, size: seen.body.length })
      }
      if (path === "/deployments" && seen.method === "POST") {
        created = JSON.parse(seen.body.toString())
        return send(200, { ...state, status: "queued", done: false })
      }
      if (path === "/deployments/dpl_1/logs") {
        const round = options.logs?.[logRound++] ?? [{ type: "log", id: "l1", text: "Publication", level: "info" }, { type: "state", ...state }]
        res.writeHead(200, { "content-type": "application/x-ndjson" })
        res.end(round.map((line) => JSON.stringify(line)).join("\n") + "\n")
        return
      }
      if (path === "/deployments/dpl_1") return send(200, { ...state, production: true, branch: "main", commitSha: null })
      const host = hostAnswer(seen)
      if (host) return send(host.status ?? 200, host.json)
      const product = productAnswer(seen)
      if (product) return send(product.status ?? 200, product.json)
      const org = orgAnswer(seen)
      if (org?.bytes) return sendBytes({ ...org, bytes: org.bytes })
      if (org) return send(org.status ?? 200, org.json, org.headers)
      return send(404, { title: "Introuvable", status: 404 })
    })
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("pas d'adresse")
  return {
    api: `http://127.0.0.1:${address.port}`,
    calls,
    stored,
    created: () => created,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve(undefined))
        server.closeAllConnections()
      }),
  }
}
