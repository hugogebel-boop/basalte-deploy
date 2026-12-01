// Connexion par appareil (RFC 8628) contre une fausse API : attente, ralentissement, expiration, refus, succès.
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { describe, it } from "node:test"

import { deviceLogin } from "../src/device.js"
import { cleanEnv, runCli } from "./helpers.js"

const START = {
  device_code: "dc_secret",
  user_code: "BCDF-GHJK",
  verification_uri: "https://app.hgdc.ch/appareil",
  verification_uri_complete: "https://app.hgdc.ch/appareil?code=BCDF-GHJK",
  expires_in: 600,
  interval: 5,
}

/**
 * Fausse API : `/device/code` rend START, `/device/token` rend tour à tour les réponses de `answers`.
 * @param {Array<{ status: number, json: unknown }>} answers
 */
async function deviceApi(answers) {
  /** @type {Array<{ path: string, body: any }>} */
  const calls = []
  const server = createServer((req, res) => {
    /** @type {Buffer[]} */
    const chunks = []
    req.on("data", (c) => chunks.push(c))
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}")
      calls.push({ path: req.url ?? "", body })
      const answer = req.url === "/api/v1/device/code" ? { status: 200, json: START } : answers.shift() ?? { status: 400, json: { error: "expired_token" } }
      res.writeHead(answer.status, { "content-type": "application/json" })
      res.end(JSON.stringify(answer.json))
    })
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)))
  const address = /** @type {import("node:net").AddressInfo} */ (server.address())
  return { url: `http://127.0.0.1:${address.port}`, calls, close: () => new Promise((r) => server.close(() => r(undefined))) }
}

/** Déroule la connexion avec une horloge factice : chaque attente avance l'heure, sans dormir. */
async function login(/** @type {Array<{ status: number, json: unknown }>} */ answers) {
  const api = await deviceApi(answers)
  let clock = 0
  /** @type {number[]} */
  const waits = []
  /** @type {unknown[]} */
  const shown = []
  try {
    const result = await deviceLogin({
      api: api.url,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms)
        clock += ms
      },
      onCode: (start) => shown.push(start),
    }).then(
      (grant) => ({ grant, error: undefined }),
      (/** @type {any} */ error) => ({ grant: undefined, error }),
    )
    return { ...result, waits, shown, calls: api.calls }
  } finally {
    await api.close()
  }
}

const pending = { status: 400, json: { error: "authorization_pending" } }
const granted = { status: 200, json: { access_token: "hgdc_host_secretkey1234567890", token_type: "Bearer", expires_in: 7776000, basalte: { module: "host", organization_id: "org_1", organization_name: "Acme" } } }

describe("connexion par appareil", () => {
  it("attend au rythme annoncé, puis rend la clé et son module", async () => {
    const run = await login([pending, pending, granted])
    assert.equal(run.error, undefined)
    assert.deepEqual(run.grant, { token: "hgdc_host_secretkey1234567890", module: "host", organizationId: "org_1", organizationName: "Acme" })
    assert.deepEqual(run.waits, [5000, 5000, 5000])
    assert.equal(run.shown.length, 1)
    const polls = run.calls.filter((c) => c.path === "/api/v1/device/token")
    assert.equal(polls.length, 3)
    for (const poll of polls) assert.deepEqual(poll.body, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: "dc_secret" })
  })

  it("ralentit de 5 s à chaque slow_down", async () => {
    const run = await login([{ status: 400, json: { error: "slow_down" } }, pending, granted])
    assert.equal(run.error, undefined)
    assert.deepEqual(run.waits, [5000, 10000, 10000])
  })

  it("expiré : code 3", async () => {
    const run = await login([pending, { status: 400, json: { error: "expired_token" } }])
    assert.equal(run.error?.exit, 3)
    assert.match(run.error?.message, /expiré/)
  })

  it("refusé dans l'application : code 3", async () => {
    const run = await login([{ status: 400, json: { error: "access_denied" } }])
    assert.equal(run.error?.exit, 3)
    assert.match(run.error?.message, /refusée/)
  })

  it("s'arrête à l'échéance annoncée, même si l'API attend encore", async () => {
    const run = await login(Array.from({ length: 200 }, () => pending))
    assert.equal(run.error?.exit, 3)
    assert.equal(run.waits.length, 600 / 5)
  })
})

describe("basalte login hors terminal", () => {
  it("refuse sans --token-stdin, avec un message clair (2)", async () => {
    const env = await cleanEnv()
    const run = await runCli(["login"], { env })
    assert.equal(run.code, 2)
    assert.match(run.stderr, /Hors terminal/)
    assert.match(run.stderr, /--token-stdin/)
  })
})

describe("clé enregistrée avec son module", () => {
  it("sert pour son module seulement, et le dit aux autres", async () => {
    const env = await cleanEnv()
    const { saveToken, findToken, requireToken } = await import("../src/token.js")
    saveToken(env, "hgdc_mail_secretkey1234567890", "mail")
    assert.equal(findToken(env, "mail")?.token, "hgdc_mail_secretkey1234567890")
    assert.equal(findToken(env), undefined)
    assert.throws(() => requireToken(env), /clé mail, pas host/)
  })
})

describe("jeton personnel", () => {
  it("demande scope=personal seulement quand on le lui dit", async () => {
    for (const personal of [true, false]) {
      const api = await deviceApi([{ status: 200, json: { access_token: `hgdc_pat_${"a".repeat(38)}`, basalte: { kind: "personal" } } }])
      try {
        const grant = await deviceLogin({ api: api.url, personal, sleep: async () => {}, onCode: () => {} })
        assert.equal(grant.kind, "personal")
        const opened = api.calls.find((call) => call.path === "/api/v1/device/code")
        assert.deepEqual(opened?.body, personal ? { client_id: "basalte-cli", scope: "personal" } : { client_id: "basalte-cli" })
      } finally {
        await api.close()
      }
    }
  })
})
