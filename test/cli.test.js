// L'exécutable lui-même, lancé comme un utilisateur le lance, contre la fausse API : aide, codes de sortie, deploy,
// login, whoami, logout.

import assert from "node:assert/strict"
import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"

import { WHOAMI } from "./fake-org.js"
import { ALIAS, api, cleanEnv, deployEnv, KEY, onlyJson, runCli } from "./helpers.js"

describe("aide", () => {
  it("liste les commandes, les codes de sortie, et l'aide de chaque commande", async () => {
    const env = await cleanEnv()
    const top = await runCli(["--help"], { env })
    assert.equal(top.code, 0)
    for (const word of ["deploy", "whoami", "login", "logout", "Codes de sortie", "BASALTE_TOKEN"]) assert.match(top.stdout, new RegExp(word))
    const deploy = await runCli(["deploy", "--help"], { env })
    assert.equal(deploy.code, 0)
    assert.match(deploy.stdout, /--project <valeur>/)
    const bare = await runCli([], { env })
    assert.equal(bare.code, 2)
    assert.equal(bare.stdout, "")
  })

  it("aide par famille : les commandes groupées, et `basalte mail contacts --help` liste la famille", async () => {
    const env = await cleanEnv()
    const top = await runCli(["--help"], { env })
    assert.match(top.stdout, /E-mails :\n {2}mail +e-mails envoyés ou programmés, compte du jour \(send, list, get, cancel, reschedule, account\)\n {2}mail domains +domaines d'envoi et enregistrements DNS \(list, get, add, verify, remove, project\)\n/)
    assert.match(top.stdout, /status monitors +moniteurs, leurs contrôles et leurs pannes \(list, get, create, update, delete, pause, resume, checks, outages, project\)/)
    const family = await runCli(["mail", "contacts", "--help"], { env })
    assert.equal(family.code, 0)
    assert.match(family.stdout, /mail contacts remove <id> +Supprime le contact/)
    assert.doesNotMatch(family.stdout, /mail webhooks/)
    const json = await runCli(["status", "--help", "--json"], { env })
    assert.equal(onlyJson(json.stdout).commands.length, 57)
    assert.equal((await runCli(["nope", "--help"], { env })).code, 2, "famille inconnue")
  })

  it("--help --json décrit tout ce que la CLI accepte", async () => {
    const { code, stdout } = await runCli(["--help", "--json"], { env: await cleanEnv() })
    assert.equal(code, 0)
    const all = onlyJson(stdout)
    assert.deepEqual(
      all.commands.map((/** @type {{ name: string }} */ command) => command.name),
      [
        "deploy", "whoami", "login", "logout", "orgs", "switch", "link", "unlink", "projects list", "projects get", "projects create",
        "projects update", "projects delete", "projects git repos", "projects git detect", "projects git import",
        "projects git workflow", "projects git disconnect", "projects git detach", "projects retention get",
        "projects retention set", "deployments list",
        "deployments get", "deployments promote", "deployments rollback", "deployments rollback-targets",
        "deployments cancel", "deployments redeploy", "deployments delete", "domains list", "domains get", "domains add",
        "domains check", "domains set", "domains remove", "logs", "env list", "env set", "env remove", "env audit", "env get",
        "keys list", "keys revoke", "keys create",
        "mail send", "mail list", "mail get", "mail cancel", "mail reschedule", "mail account", "mail domains list",
        "mail domains get", "mail domains add", "mail domains verify", "mail domains remove", "mail domains project", "mail contacts list",
        "mail contacts get", "mail contacts add", "mail contacts update", "mail contacts remove", "mail contacts status", "mail contacts import",
        "mail contacts fields", "mail lists list", "mail lists add", "mail lists remove", "mail templates list",
        "mail templates get", "mail templates create", "mail templates update", "mail templates remove",
        "mail brands get", "mail brands set", "mail assets list", "mail assets remove", "mail broadcasts list", "mail broadcasts get", "mail broadcasts create",
        "mail broadcasts update", "mail broadcasts remove", "mail broadcasts duplicate", "mail broadcasts test",
        "mail broadcasts send", "mail broadcasts cancel", "mail webhooks list", "mail webhooks get", "mail webhooks add",
        "mail webhooks update", "mail webhooks remove", "mail webhooks deliveries", "mail keys list", "mail keys create", "mail keys revoke",
        "mail settings retention", "mail settings quota-request", "mail admin suspend", "mail admin resume",
        "mail admin resume-stream", "mail admin approve", "mail admin decide-quota",
        "status monitors list", "status monitors get", "status monitors create", "status monitors update",
        "status monitors delete", "status monitors pause", "status monitors resume", "status monitors checks",
        "status monitors outages", "status monitors project", "status incidents list",
        "status incidents get", "status incidents create", "status incidents update", "status incidents resolve",
        "status incidents rename", "status incidents edit-update", "status incidents take-over", "status incidents merge",
        "status incidents delete",
        "status maintenances list", "status maintenances create", "status pages list", "status pages get",
        "status pages create", "status pages update", "status pages publish", "status pages test-email", "status pages unpublish",
        "status pages delete", "status pages domain get", "status pages domain set", "status pages domain verify",
        "status pages domain remove", "status subscribers list", "status subscribers remove", "status components list",
        "status components add", "status components update", "status components remove", "status channels list",
        "status channels add", "status channels remove", "status channels test", "status channels deliveries",
        "status channels reminder", "status channels resend",
        "status inbound list", "status inbound get", "status inbound add", "status inbound update",
        "status inbound rotate", "status inbound test", "status inbound remove", "status keys list", "status keys create", "status keys revoke", "analytics sites list", "analytics sites get",
        "analytics sites add", "analytics sites update", "analytics sites retry", "analytics sites snippet",
        "analytics sites remove", "analytics report", "analytics realtime", "analytics export", "analytics keys list", "analytics keys create", "analytics keys revoke", "docs projects list",
        "docs projects get", "docs projects create", "docs projects update", "docs projects remove", "docs sync",
        "docs publications", "docs feedback", "docs onboarding step", "docs onboarding finish", "docs keys list", "docs keys create", "docs keys revoke", "org show", "org members",
        "org projects", "org activity", "org create", "org update", "org members invite", "org members cancel-invite",
        "org members role", "org members remove", "org members transfer", "org projects create", "org projects update",
        "org projects delete", "org branding set", "org branding remove-logo", "org allowlist add", "org allowlist remove",
        "billing invoices list", "billing invoices get", "billing invoices download",
        "billing contracts list", "billing contracts get", "billing contracts download", "billing files list", "billing files download", "billing profile",
        "billing schedules", "billing invoices create", "billing invoices update", "billing invoices delete",
        "billing invoices publish", "billing invoices render", "billing invoices paid", "billing invoices unpaid",
        "billing invoices cancel", "billing contracts request", "billing contracts cancel", "billing schedules create",
        "billing schedules update", "billing schedules enable", "billing schedules disable", "billing schedules delete",
        "billing schedules issue", "billing profile set", "billing files delete", "tickets list", "tickets get",
        "tickets create", "tickets update", "tickets done", "tickets delete", "tickets projects list", "tickets projects get",
        "tickets projects create", "tickets projects update", "tickets time list", "tickets time log", "tickets time delete", "tickets sheet get", "tickets sheet update",
        "contacts list", "contacts create", "contacts update", "contacts delete", "ledger accounts", "ledger years list",
        "ledger years open", "ledger years close", "ledger entries", "ledger post", "ledger reverse", "ledger statements",
        "ledger import", "ledger movements", "ledger book", "ledger auto", "ledger ignore", "ledger restore", "ledger rules list",
        "ledger rules add", "ledger rules remove", "ledger assets add", "ledger receipts list", "ledger receipts attach",
        "ledger receipts download", "ledger receipts remove", "mcp",
      ],
    )
    const effect = (/** @type {string} */ name) => all.commands.find((/** @type {{ name: string }} */ command) => command.name === name).effect
    assert.deepEqual(["projects list", "mail send", "deployments promote", "env set"].map(effect), ["read", "write", "destructive", "destructive"])
    const destructive = [
      "mail contacts remove", "mail webhooks remove", "mail broadcasts send", "status monitors delete", "status pages unpublish",
      "status pages delete", "status pages domain remove", "status subscribers remove", "status components remove",
      "status channels remove", "status inbound rotate", "status inbound remove", "status incidents merge", "status incidents delete",
      "analytics sites remove", "docs projects remove", "mail keys revoke", "status keys revoke", "analytics keys revoke",
      "docs keys revoke", "tickets delete", "tickets time delete", "ledger years close",
      "ledger receipts remove",
    ]
    assert.deepEqual(destructive.map(effect), destructive.map(() => "destructive"))
    for (const command of all.commands) {
      assert.ok(command.summary.length > 20, `${command.name} : résumé`)
      assert.ok(command.examples.length >= 1, `${command.name} : au moins un exemple`)
      for (const option of command.options) assert.ok(option.description, `${command.name} --${option.name} : description`)
      // Une suppression ou un envoi à une liste demande --yes hors terminal.
      if (destructive.includes(command.name)) assert.ok(command.options.some((/** @type {{ name: string }} */ o) => o.name === "yes"), command.name)
    }
    assert.deepEqual(
      all.exitCodes.map((/** @type {{ code: number }} */ exit) => exit.code),
      [0, 1, 2, 3, 4, 5, 6],
    )
    const deploy = all.commands[0]
    assert.ok(deploy.options.some((/** @type {{ name: string }} */ option) => option.name === "json"))
  })
})

describe("erreurs et codes de sortie", () => {
  it("option inconnue, argument en trop, commande inconnue : usage (2)", async () => {
    const env = await cleanEnv()
    for (const args of [["deploy", "--nope"], ["deploy", "x"], ["nope"], ["--zz"]]) {
      const { code, stderr } = await runCli(args, { env })
      assert.equal(code, 2, args.join(" "))
      assert.match(stderr, /Erreur :/)
    }
    const json = await runCli(["deploy", "--nope", "--json"], { env })
    assert.equal(json.code, 2)
    assert.deepEqual(onlyJson(json.stdout).error.code, "usage")
  })

  it("clé absente : authentification (3), sans appel à l'API", async () => {
    const server = await api()
    const { code, stdout } = await runCli(["deploy", "--project", "site", "--api", server.api, "--json"], { env: await cleanEnv() })
    assert.equal(code, 3)
    assert.equal(onlyJson(stdout).error.code, "auth_missing")
    assert.equal(server.calls.length, 0)
  })

  it("problem+json de l'API : refus (5) avec son motif ; clé refusée (3) ; projet introuvable (4)", async () => {
    const server = await api({
      override: (req) =>
        req.method === "POST" && req.path === "/builds"
          ? { status: 422, json: { type: "https://hgdc.ch/problems/validation_failed", title: "Invalide", status: 422, detail: "Branche trop longue.", errors: { branch: "200 caractères au plus." } } }
          : undefined,
    })
    const env = await deployEnv({ BASALTE_TOKEN: KEY })
    const refused = await runCli(["deploy", "--project", "site", "--api", server.api, "--json"], { env })
    assert.equal(refused.code, 5)
    const error = onlyJson(refused.stdout).error
    assert.equal(error.code, "validation_failed")
    assert.match(error.message, /Branche trop longue/)
    assert.match(error.message, /branch : 200 caractères/)

    const denied = await runCli(["whoami", "--api", server.api], { env: { ...env, BASALTE_TOKEN: "autre" } })
    assert.equal(denied.code, 3)
    assert.match(denied.stdout, /Refusée par l'API/)

    const missing = await api({ override: () => ({ status: 404, json: { title: "Introuvable", status: 404 } }) })
    const notFound = await runCli(["whoami", "--api", missing.api], { env })
    assert.equal(notFound.code, 0, "une API sans la route : clé non vérifiée, pas refusée")
    assert.match(notFound.stdout, /Pas vérifiée/)
  })
})

describe("deploy", () => {
  it("--json : un objet sur stdout, le journal sur stderr, jamais la clé", async () => {
    const server = await api()
    const cwd = await mkdtemp(join(tmpdir(), "basalte-site-"))
    const { code, stdout, stderr } = await runCli(["deploy", "--project", "site", "--api", server.api, "--json"], {
      env: await deployEnv({ BASALTE_TOKEN: KEY }),
      cwd,
    })
    assert.equal(code, 0, stderr)
    assert.deepEqual(onlyJson(stdout), { ok: true, deployment: "dpl_1", url: "https://site.hgdc.cloud", status: "ready" })
    assert.match(stderr, /faux vercel .*vercel@[0-9.]+ build/)
    assert.match(stderr, /Prêt : https:\/\/site\.hgdc\.cloud/)
    assert.ok(!stdout.includes(KEY) && !stderr.includes(KEY))
    assert.equal(server.calls.filter((call) => call.method === "POST" && call.path === "/deployments").length, 1)
  })

  it("en texte, l'adresse seule sur stdout ; l'alias basalte-deploy vaut basalte deploy", async () => {
    const server = await api()
    const env = await deployEnv({ BASALTE_TOKEN: KEY, BASALTE_PROJECT: "site" })
    const text = await runCli(["--api", server.api], { env, cwd: await mkdtemp(join(tmpdir(), "basalte-site-")), bin: ALIAS })
    assert.equal(text.code, 0, text.stderr)
    assert.equal(text.stdout, "https://site.hgdc.cloud\n")
  })
})

describe("--debug", () => {
  it("une ligne par appel sur stderr (méthode, chemin, statut, durée, reprise), jamais une clé ni un corps", async () => {
    let failures = 0
    const server = await api({
      override: (req) => (req.path === "/api/v1/mail/emails" && req.method === "POST" && ++failures === 1 ? { status: 503, json: { status: 503 } } : undefined),
    })
    const deployed = await runCli(["deploy", "--project", "site", "--api", server.api, "--debug", "--json"], {
      env: await deployEnv({ BASALTE_TOKEN: KEY }),
      cwd: await mkdtemp(join(tmpdir(), "basalte-site-")),
    })
    assert.equal(deployed.code, 0, deployed.stderr)
    assert.match(deployed.stderr, /^\[debug\] GET \/api\/v1\/host\/projects\/site 200 \d+ ms$/m)
    assert.match(deployed.stderr, /^\[debug\] POST \/api\/v1\/host\/projects\/site\/builds 200 \d+ ms$/m)
    onlyJson(deployed.stdout)

    const env = await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api, BASALTE_DEBUG: "1" })
    const sent = await runCli([...["mail", "send", "--from", "a@exemple.ch", "--to", "b@exemple.ch", "--subject", "Objet-S"], "--text", "Corps-T"], { env })
    assert.equal(sent.code, 0, sent.stderr)
    assert.equal(sent.stdout, "em_1\n")
    assert.match(sent.stderr, /^\[debug\] POST \/api\/v1\/mail\/emails 503 \d+ ms$/m)
    assert.match(sent.stderr, /^\[debug\] POST \/api\/v1\/mail\/emails 200 \d+ ms, reprise 1$/m)

    const idempotency = String(server.calls.find((call) => call.idempotency)?.idempotency)
    for (const output of [deployed.stderr, sent.stderr]) {
      for (const secret of [KEY, "Bearer", "authorization", "secret-value", "Objet-S", "Corps-T", "Bonjour", idempotency, "127.0.0.1"])
        assert.ok(!output.toLowerCase().includes(secret.toLowerCase()), `--debug montre ${secret}`)
    }

    const quiet = await runCli(["mail", "list"], { env: await cleanEnv({ BASALTE_TOKEN: KEY, BASALTE_API: server.api }) })
    assert.equal(quiet.code, 0)
    assert.ok(!quiet.stderr.includes("[debug]"))
  })
})

describe("login, whoami, logout", () => {
  it("enregistre la clé (600), la montre masquée, l'éprouve par /api/v1/whoami, puis la retire", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_API: server.api })
    const offline = await cleanEnv({ BASALTE_API: "http://127.0.0.1:9" })
    offline.XDG_CONFIG_HOME = env.XDG_CONFIG_HOME
    const token = "hgdc_host_0123456789abcdef"
    const login = await runCli(["login", "--token-stdin"], { env, input: `${token}\n` })
    assert.equal(login.code, 0, login.stderr)
    const file = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte", "auth.json")
    // Sous Windows, Node ne règle que la lecture seule : le mode n'y dit rien (README).
    if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600)

    // API injoignable : ce que le poste sait, et la clé dite non vérifiée.
    const local = await runCli(["whoami", "--json"], { env: offline })
    assert.equal(local.code, 0)
    const [unchecked] = onlyJson(local.stdout).keys
    assert.deepEqual({ ...unchecked }, { module: "host", key: "hgdc_host_…cdef", source: file, status: "unchecked", whoami: null })
    const localText = await runCli(["whoami"], { env: offline })
    assert.match(localText.stdout, /^Déploiements : clé hgdc_host_…cdef, lue dans .*\.\n {2}Pas vérifiée : l'API n'a pas répondu/)

    const saved = await runCli(["whoami"], { env })
    assert.equal(saved.code, 3, "la clé enregistrée n'est pas celle de la fausse API")
    assert.match(saved.stdout, /Refusée par l'API : clé inconnue, révoquée ou échue\./)

    const checked = await runCli(["login", "--token-stdin"], { env, input: KEY })
    assert.equal(checked.code, 0)
    const verified = await runCli(["whoami", "--json"], { env })
    assert.equal(verified.code, 0, verified.stderr)
    const [valid] = onlyJson(verified.stdout).keys
    assert.equal(valid.status, "valid")
    assert.deepEqual(valid.whoami, WHOAMI, "--json : la réponse de l'API telle quelle")
    const text = await runCli(["whoami"], { env })
    assert.equal(
      text.stdout,
      [
        `Déploiements : clé …, lue dans ${file}.`,
        "  Organisation       : Acme SA",
        "  Nom de la clé      : Poste de travail (test-…-key)",
        "  Accès              : accès complet",
        "  Lit l'organisation : oui",
        "  Lit la facturation : oui",
        "  Expire le          : jamais",
        "",
      ].join("\n"),
    )
    for (const output of [login, local, verified, text]) assert.ok(!output.stdout.includes(token) && !output.stderr.includes(token))

    const logout = await runCli(["logout", "--api", server.api], { env })
    assert.equal(logout.code, 0)
    assert.match(logout.stderr, /Clé révoquée et retirée de ce poste/)
    assert.equal((await runCli(["whoami"], { env })).code, 3)
  })

  /** @param {string} api @param {string} token @param {string} [module] */
  async function loggedIn(api, token, module) {
    const env = await cleanEnv({ BASALTE_API: api })
    const dir = join(/** @type {string} */ (env.XDG_CONFIG_HOME), "basalte")
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, "auth.json"), JSON.stringify(module ? { token, module } : { token }))
    return { env, file: join(dir, "auth.json") }
  }
  const revokes = (/** @type {{ calls: Array<{ path: string, auth: string | undefined }> }} */ server) =>
    server.calls.filter((call) => call.path === "/api/v1/device/revoke")

  it("logout révoque la clé enregistrée : 204 révoquée, 401 déjà invalide ; le fichier part dans les deux cas", async () => {
    const server = await api()
    const ok = await loggedIn(server.api, KEY, "mail")
    const revoked = await runCli(["logout", "--json"], { env: ok.env })
    assert.equal(revoked.code, 0, revoked.stderr)
    assert.deepEqual(onlyJson(revoked.stdout), { ok: true, removed: true, revoked: true })
    assert.equal(revokes(server)[0]?.auth, `Bearer ${KEY}`)
    await assert.rejects(stat(ok.file))

    const stale = await loggedIn(server.api, "hgdc_mail_revoquee_0000")
    const invalid = await runCli(["logout"], { env: stale.env })
    assert.equal(invalid.code, 0)
    assert.match(invalid.stderr, /déjà plus valable\. Retirée de ce poste/)
    await assert.rejects(stat(stale.file))
  })

  it("logout sans la route (404) ou sans réseau : retire la clé, dit qu'elle reste active, revoked: false", async () => {
    const server = await api({ override: (req) => (req.path === "/api/v1/device/revoke" ? { status: 404, json: {} } : undefined) })
    for (const address of [server.api, "http://127.0.0.1:9"]) {
      const { env, file } = await loggedIn(address, KEY, "status")
      const json = await runCli(["logout", "--json"], { env })
      assert.equal(json.code, 0, json.stderr)
      assert.deepEqual(onlyJson(json.stdout), { ok: true, removed: true, revoked: false })
      await assert.rejects(stat(file))
      const again = await loggedIn(address, KEY, "status")
      const text = await runCli(["logout"], { env: again.env })
      assert.equal(text.code, 0)
      assert.match(text.stderr, /toujours active.*app\.hgdc\.ch, page « Clés d'API » du module Surveillance/)
    }
    assert.equal(revokes(server).length, 2)
  })

  it("logout ne révoque jamais BASALTE_TOKEN", async () => {
    const server = await api()
    const env = await cleanEnv({ BASALTE_API: server.api, BASALTE_TOKEN: KEY })
    const out = await runCli(["logout", "--json"], { env })
    assert.equal(out.code, 0)
    assert.deepEqual(onlyJson(out.stdout), { ok: true, removed: false, revoked: false })
    assert.equal(server.calls.length, 0)
  })

  it("refuse login sans --token-stdin et une entrée vide (2)", async () => {
    const env = await cleanEnv()
    assert.equal((await runCli(["login"], { env })).code, 2)
    assert.equal((await runCli(["login", "--token-stdin"], { env, input: "" })).code, 2)
  })
})
