// Organisation et facturation en lecture : commandes, choix de la clé (une après l'autre sur 403), téléchargements.
import assert from "node:assert/strict"
import { mkdtemp, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { describe, it } from "node:test"

import { Output } from "../src/output.js"
import { findCommand } from "../src/registry.js"
import { MEMBER_EMAIL, PDF } from "./fake-org.js"
import { api, cleanEnv, commandCases, KEY, onlyJson, runCli } from "./helpers.js"

const ORG = "/api/v1/org"
const BILLING = `${ORG}/billing`

commandCases([
  {
    args: ["org", "show"],
    path: ORG,
    text: /^Identifiant +: org_1\nNom +: Acme\nSlug +: acme\nIDE +: CHE-123\.456\.789\nVérifiée +: oui\nMembres +: 2\nProjets +: 1$/m,
    json: (r) => assert.equal(r.member_count, 2),
    usage: ["org", "show", "--module", "billing"],
  },
  {
    args: ["org", "members"],
    path: `${ORG}/members`,
    text: /^Ada +ada@exemple\.ch +owner\nMia +mia@exemple\.ch +member$/m,
    json: (r) => assert.deepEqual(Object.keys(r.data[0]), ["name", "email", "role"]),
    usage: ["org", "members", "en-trop"],
  },
  {
    args: ["org", "projects"],
    path: `${ORG}/projects`,
    text: /^site +cp_1 +Site +website +host, analytics$/m,
    json: (r) => assert.equal(r.data[0].kind, "website"),
    usage: ["org", "projects", "--limit", "5"],
  },
  {
    args: ["org", "activity"],
    path: `${ORG}/activity`,
    text: /^2026-11-30 10:00 +Ada +invitation\.sent +mia@exemple\.ch +member$/m,
    json: (r) => assert.equal(r.next_cursor, "c2"),
    usage: ["org", "activity", "--cursor"],
  },
  {
    args: ["billing", "invoices", "list"],
    path: `${BILLING}/invoices`,
    text: /^inv_1 +HGDC-2026-001 +à payer +1'000\.00 CHF +échéance \d{4}-\d{2}-\d{2}$/m,
    json: (r) => assert.equal(r.data[0].totalCents, 100000),
    usage: ["billing", "invoices", "list", "--limit"],
  },
  {
    args: ["billing", "invoices", "get", "inv_1"],
    path: `${BILLING}/invoices/inv_1`,
    text: /Numéro +: HGDC-2026-001\nÉtat +: à payer\nMontant +: 1'000\.00 CHF[\s\S]*Hébergement \(décembre\) +1 mois +1'200\.00 CHF\nAcompte : Acompte d'octobre +-200\.00 CHF/,
    json: (r) => assert.equal(r.lines[0].unitPriceCents, 120000),
    usage: ["billing", "invoices", "get"],
  },
  {
    args: ["billing", "contracts", "list"],
    path: `${BILLING}/contracts`,
    text: /^ctr_1 +Contrat de service +à signer +Ada$/m,
    json: (r) => assert.equal(r.data[0].status, "awaiting_signature"),
    usage: ["billing", "contracts", "list", "--cursor"],
  },
  {
    args: ["billing", "contracts", "get", "ctr_1"],
    path: `${BILLING}/contracts/ctr_1`,
    text: /SHA-256 original +: a{64}\n\nHistorique :\n {2}\d{4}-\d{2}-\d{2} \d{2}:\d{2} {2}signature demandée \(Équipe HGDC\)/,
    json: (r) => assert.equal(r.contract.signedSha256, null),
    usage: ["billing", "contracts", "get"],
  },
  {
    args: ["billing", "files", "list"],
    path: `${BILLING}/files`,
    text: /^fil_1 +\.\.\/offre 2026\.pdf +20 Ko +application\/pdf +\d{4}-\d{2}-\d{2} +par HGDC$/m,
    json: (r) => assert.equal(r.data[0].size, 20480),
    usage: ["billing", "files", "list", "--limit"],
  },
  {
    args: ["billing", "profile"],
    path: `${BILLING}/profile`,
    text: /^Nom +: Acme SA\nAdresse +: Rue du Lac 12\nLocalité +: 1110 Morges\nPays +: CH\nE-mail +: compta@acme\.ch/m,
    json: (r) => assert.equal(r.profile.address.postalCode, "1110"),
    usage: ["billing", "profile", "en-trop"],
  },
  {
    args: ["billing", "schedules"],
    path: `${BILLING}/schedules`,
    text: /^sch_1 +Hébergement +chaque mois +1'200\.00 CHF +actif +prochaine le \d{4}-\d{2}-\d{2}$/m,
    json: (r) => assert.equal(r.data[0].cadenceMonths, 1),
    usage: ["billing", "schedules", "--module"],
  },
])

const FORBIDDEN = { status: 403, json: { type: "https://hgdc.ch/problems/insufficient_scope", title: "Refusé", status: 403, detail: "Cette clé ne lit pas l'organisation." } }

const NO_WHOAMI = { status: 404, json: { title: "Introuvable", status: 404 } }

/**
 * Une fausse API où seule la clé KEY lit l'organisation ; toute autre clé reçoit 403 sous `/api/v1/org`. Sans
 * `whoami`, la route `GET /api/v1/whoami` répond 404 (une API d'avant) : l'ordre des clés reste celui des modules.
 * @param {Record<string, string>} keys les variables de clés de l'environnement
 * @param {{ whoami?: boolean }} [options]
 */
async function orgSetup(keys, options = {}) {
  const server = await api({
    override: (req) => {
      if (req.path === WHOAMI_PATH) return options.whoami ? undefined : NO_WHOAMI
      return req.path.startsWith(ORG) && req.auth !== `Bearer ${KEY}` ? FORBIDDEN : undefined
    },
  })
  return { server, env: await cleanEnv({ ...keys, BASALTE_API: server.api }) }
}
const WHOAMI_PATH = "/api/v1/whoami"
/** Les clés des appels à l'organisation, sans ceux de whoami. */
const authsOf = (/** @type {Awaited<ReturnType<typeof api>>} */ server) => server.calls.filter((call) => call.path.startsWith(ORG)).map((call) => call.auth)

describe("choix de la clé de org et billing", () => {
  it("403 sur la première clé, 200 sur la suivante : code 0 ; --debug dit le module essayé, jamais la clé", async () => {
    const { server, env } = await orgSetup({ BASALTE_TOKEN: "hgdc_host_partielle", BASALTE_STATUS_TOKEN: KEY, BASALTE_DOCS_TOKEN: "hgdc_docs_autre" })
    const out = await runCli(["org", "show", "--debug"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(authsOf(server), ["Bearer hgdc_host_partielle", `Bearer ${KEY}`])
    assert.match(out.stderr, /\[debug\] clé essayée : host\n\[debug\] GET \/api\/v1\/org 403 [\s\S]*\[debug\] clé essayée : status\n\[debug\] GET \/api\/v1\/org 200/)
    for (const secret of ["hgdc_host_partielle", KEY]) assert.ok(!out.stderr.includes(secret) && !out.stdout.includes(secret))
  })

  it("ordre host, mail, status, analytics, docs ; la clé de `basalte login` prend la place de son module", async () => {
    const { server, env } = await orgSetup({ BASALTE_DOCS_TOKEN: KEY, BASALTE_MAIL_TOKEN: "hgdc_mail_a" })
    assert.equal((await runCli(["login", "--token-stdin", "--module", "analytics"], { env, input: "hgdc_analytics_b" })).code, 0)
    assert.equal((await runCli(["billing", "profile"], { env })).code, 0)
    assert.deepEqual(authsOf(server), ["Bearer hgdc_mail_a", "Bearer hgdc_analytics_b", `Bearer ${KEY}`])
  })

  it("toutes refusées : code 3 et le remède propre à org ou à billing, chaque clé essayée une fois", async () => {
    const { server, env } = await orgSetup({ BASALTE_TOKEN: "hgdc_host_a", BASALTE_MAIL_TOKEN: "hgdc_mail_b" })
    const org = await runCli(["org", "members", "--json"], { env })
    assert.equal(org.code, 3)
    assert.equal(onlyJson(org.stdout).error.remedy, "Aucune de tes clés ne peut lire l'organisation. Reconnecte-toi avec `basalte login`, choisis l'accès complet et coche « Lire l'organisation ».")
    assert.equal(authsOf(server).length, 2)
    const billing = await runCli(["billing", "invoices", "list"], { env })
    assert.equal(billing.code, 3)
    assert.match(billing.stderr, /Aucune de tes clés ne peut lire la facturation\. .*coche « Lire la facturation »\./)
  })

  it("--module : cette clé seule ; un 401 ne passe pas à la suivante ; aucune clé : 3", async () => {
    const { server, env } = await orgSetup({ BASALTE_TOKEN: "hgdc_host_a", BASALTE_MAIL_TOKEN: KEY })
    assert.equal((await runCli(["org", "show", "--module", "host"], { env })).code, 3)
    assert.deepEqual(authsOf(server), ["Bearer hgdc_host_a"])
    assert.equal((await runCli(["org", "show", "--module", "mail"], { env })).code, 0)
    assert.equal(server.calls.length, 2, "--module : aucun appel à whoami")
    const expired = await api({ override: (req) => (req.path === WHOAMI_PATH ? NO_WHOAMI : undefined) })
    const unknown = await runCli(["org", "show"], { env: await cleanEnv({ BASALTE_TOKEN: "hgdc_host_echue", BASALTE_MAIL_TOKEN: KEY, BASALTE_API: expired.api }) })
    assert.equal(unknown.code, 3)
    assert.equal(authsOf(expired).length, 1)
    const none = await runCli(["org", "show", "--json"], { env: await cleanEnv({ BASALTE_API: expired.api }) })
    assert.equal(none.code, 3)
    assert.match(onlyJson(none.stdout).error.remedy, /BASALTE_TOKEN, BASALTE_MAIL_TOKEN, BASALTE_STATUS_TOKEN, BASALTE_ANALYTICS_TOKEN, BASALTE_DOCS_TOKEN/)
  })

  it("whoami dit quelle clé lit : elle passe devant, un seul appel à l'organisation ; une seule clé : pas de whoami", async () => {
    const { server, env } = await orgSetup({ BASALTE_TOKEN: "hgdc_host_partielle", BASALTE_STATUS_TOKEN: KEY }, { whoami: true })
    const out = await runCli(["billing", "invoices", "list"], { env })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(authsOf(server), [`Bearer ${KEY}`])
    assert.equal(server.calls.filter((call) => call.path === WHOAMI_PATH).length, 2)
    const single = await orgSetup({ BASALTE_TOKEN: KEY }, { whoami: true })
    assert.equal((await runCli(["org", "show"], { env: single.env })).code, 0)
    assert.deepEqual(single.server.calls.map((call) => call.path), [ORG])
  })

  it("membres : les adresses dans la sortie, jamais dans --debug ; facture inconnue : 4", async () => {
    const { env } = await orgSetup({ BASALTE_TOKEN: KEY })
    const out = await runCli(["org", "members", "--debug"], { env })
    assert.ok(out.stdout.includes(MEMBER_EMAIL))
    assert.ok(!out.stderr.includes(MEMBER_EMAIL))
    assert.equal((await runCli(["billing", "invoices", "get", "inv_9"], { env })).code, 4)
  })
})

describe("téléchargements de la facturation", () => {
  it("PDF d'une facture : nom tiré du numéro, octet pour octet ; jamais par-dessus sans --force", async () => {
    const { env } = await orgSetup({ BASALTE_TOKEN: KEY })
    const cwd = await mkdtemp(join(tmpdir(), "basalte-pdf-"))
    const first = await runCli(["billing", "invoices", "download", "inv_1"], { env, cwd })
    assert.equal(first.code, 0, first.stderr)
    assert.equal(first.stdout, `${join(cwd, "hgdc-2026-001.pdf")}\n`)
    assert.deepEqual(await readFile(join(cwd, "hgdc-2026-001.pdf")), PDF)
    const again = await runCli(["billing", "invoices", "download", "inv_1", "--json"], { env, cwd })
    assert.equal(again.code, 2)
    assert.match(onlyJson(again.stdout).error.message, /hgdc-2026-001\.pdf existe déjà : rien n'est remplacé\./)
    const forced = await runCli(["billing", "invoices", "download", "inv_1", "--force", "--json"], { env, cwd })
    assert.equal(forced.code, 0)
    assert.equal(onlyJson(forced.stdout).size, PDF.length)
    const piped = await runCli(["billing", "invoices", "download", "inv_1", "-o", "-"], { env })
    assert.deepEqual(piped.bytes, PDF)
    assert.equal((await runCli(["billing", "invoices", "download", "inv_1", "-o", "-", "--json"], { env })).code, 2)
  })

  it("contrat : l'original par défaut (copy=original), la copie signée avec --signed, « pas encore signé » sur 404", async () => {
    const { server, env } = await orgSetup({ BASALTE_TOKEN: KEY })
    const cwd = await mkdtemp(join(tmpdir(), "basalte-contract-"))
    const first = await runCli(["billing", "contracts", "download", "ctr_1"], { env, cwd })
    assert.equal(first.code, 0, first.stderr)
    assert.deepEqual(await readFile(join(cwd, "Contrat de service.pdf")), PDF)
    assert.equal(server.calls.at(-1)?.query.get("copy"), "original")
    assert.equal((await runCli(["billing", "contracts", "download", "ctr_1"], { env, cwd })).code, 2, "jamais par-dessus sans --force")
    const signed = await runCli(["billing", "contracts", "download", "ctr_1", "--signed", "--json"], { env, cwd })
    assert.equal(signed.code, 4)
    assert.equal(server.calls.at(-1)?.query.get("copy"), "signed")
    assert.match(onlyJson(signed.stdout).error.message, /pas encore signé/)
    const piped = await runCli(["billing", "contracts", "download", "ctr_1", "-o", "-"], { env })
    assert.deepEqual(piped.bytes, PDF)
  })

  it("fichier déposé : son nom sans dossier (« ../ » retiré)", async () => {
    const { env } = await orgSetup({ BASALTE_TOKEN: KEY })
    const cwd = await mkdtemp(join(tmpdir(), "basalte-file-"))
    const out = await runCli(["billing", "files", "download", "fil_1"], { env, cwd })
    assert.equal(out.code, 0, out.stderr)
    assert.deepEqual(await readFile(join(cwd, "offre 2026.pdf")), PDF)
  })

  it("vers un terminal : refusé (2) avant tout appel", async () => {
    const server = await api()
    let written = 0
    const output = new Output({ json: false, stdout: { write: () => (written += 1), isTTY: true }, stderr: { write: () => true }, env: {} })
    const { command, rest } = findCommand(["billing", "invoices", "download", "inv_1", "-o", "-"])
    const env = { BASALTE_TOKEN: KEY, BASALTE_API: server.api }
    const code = await command.run({ env, cwd: process.cwd(), stdin: new PassThrough(), output }, command.parse(rest)).catch((error) => output.error(error))
    assert.equal(code, 2)
    assert.equal(written, 0)
    assert.equal(server.calls.length, 0)
  })
})
