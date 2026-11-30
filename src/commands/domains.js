// Famille `domains` : les noms de domaine d'un projet de Déploiements, `/api/v1/host/projects/:project/domains…`
// (routes : `convex/host/api.ts` du module `id`, formes : `shared/host/manage.ts` et `domain.ts`). `<domaine>`
// accepte l'identifiant ou le nom. Les écritures demandent une clé d'accès complet : 403 pour une clé de dépôt.

import { ProjectCommand, withKeyRemedy } from "../api-command.js"
import { stringOf } from "../command.js"
import { EXIT, usageError } from "../errors.js"
import { intOf } from "../options.js"
import { align } from "../output.js"
import { confirm, YES } from "../stdin.js"
import { pollUntil, waitOptions, waitPlan } from "../wait.js"

/**
 * @typedef {{ type: string, name: string, value: string, ok: boolean, state: "ok" | "wrong" | "optional" | "missing" }} DnsRecord
 * @typedef {{ id: string, hostname: string, status: "pending" | "verified" | "misconfigured", redirectTo: string | null,
 *   redirectStatus: number | null, gitBranch: string | null, certificate: { status: string, expiresAt?: number,
 *   issuer?: string, checkedAt: number, attempts: number } | null, lastCheckedAt: number | null, apex: boolean,
 *   foreign: { type: string, value: string }[], records: DnsRecord[] }} Domain
 */

const DOMAIN = [{ name: "domaine", description: "nom du domaine ou son identifiant (`basalte domains list`)" }]
const WAIT = { interval: 15, timeout: 600 }
const WAIT_OPTIONS = waitOptions("qu'il soit vérifié", WAIT)
const REDIRECT_STATUS = /** @type {import("../command.js").OptionSpec} */ ({ type: "string", description: "avec --redirect-to : 301, 302, 307 ou 308 (défaut : 308)" })

/** Ce que sert le domaine : le site, une redirection ou une branche. @param {Domain} d */
const targetOf = (d) => (d.redirectTo ? `redirection → ${d.redirectTo} (${d.redirectStatus ?? 308})` : d.gitBranch ? `branche ${d.gitBranch}` : "site")

/** L'état du certificat, en un mot. @param {Domain} d */
const certificateOf = (d) => (d.certificate ? d.certificate.status : "pas encore")

const day = (/** @type {number | null | undefined} */ ms) => (ms ? new Date(ms).toISOString().slice(0, 16).replace("T", " ") : null)

const STATES = { ok: "ok", wrong: "faux", optional: "facultatif", missing: "absent" }

/**
 * Les enregistrements DNS en table alignée : état, type, nom, valeur attendue ; puis ceux qui pointent ailleurs.
 * @param {Domain[]} domains
 */
function dnsTable(domains) {
  const records = domains.flatMap((d) => d.records)
  const lines = records.length ? align([["ÉTAT", "TYPE", "NOM", "VALEUR ATTENDUE"], ...records.map((r) => [STATES[r.state] ?? r.state, r.type, r.name, r.value])]) : []
  for (const d of domains) for (const f of d.foreign) lines.push(`À retirer : ${f.type} ${d.hostname} ${f.value} (pointe ailleurs)`)
  return lines
}

/** Les champs d'un domaine, puis ses enregistrements DNS. @param {import("../command.js").Context} ctx @param {Domain} d */
function showDomain(ctx, d) {
  const cert = d.certificate
  ctx.output.fields(
    d,
    [
      ["Domaine", d.hostname],
      ["Identifiant", d.id],
      ["État", d.status],
      ["Sert", targetOf(d)],
      ["Certificat", cert ? [cert.status, cert.issuer, cert.expiresAt ? `jusqu'au ${day(cert.expiresAt)}` : null].filter(Boolean).join(", ") : "pas encore"],
      ["Vérifié le", day(d.lastCheckedAt)],
    ],
    dnsTable([d]),
  )
}

/**
 * La cible envoyée : redirection, branche, ou le site (corps vide). Deux cibles à la fois : erreur d'usage.
 * @param {import("../command.js").Values} values
 */
function targetBody(values) {
  const redirectTo = stringOf(values["redirect-to"])
  const gitBranch = stringOf(values.branch)
  const redirectStatus = intOf(values, "status")
  if ([redirectTo, gitBranch, values.site || undefined].filter((v) => v !== undefined).length > 1)
    throw usageError("Une seule cible : --redirect-to, --branch ou --site.")
  if (redirectStatus !== undefined && !redirectTo) throw usageError("--status va avec --redirect-to.")
  if (redirectStatus !== undefined && ![301, 302, 307, 308].includes(redirectStatus)) throw usageError(`--status attend 301, 302, 307 ou 308 (reçu : ${redirectStatus}).`)
  return { ...(redirectTo ? { redirectTo, ...(redirectStatus ? { redirectStatus } : {}) } : {}), ...(gitBranch ? { gitBranch } : {}) }
}

/**
 * Relance la vérification jusqu'à « verified », dans le délai de `--timeout`.
 * @param {import("../command.js").Context} ctx
 * @param {import("../api.js").Client} client
 * @param {Domain} first
 * @param {ReturnType<typeof waitPlan>} plan
 * @param {number} deadline
 */
const waitVerified = (ctx, client, first, plan, deadline) =>
  pollUntil({
    first,
    read: async () => /** @type {Domain} */ (await withKeyRemedy(client.checkDomain(first.hostname))),
    done: (d) => d.status === "verified",
    label: (d) => `${d.hostname} : ${d.status}`,
    late: (d) => `${d.hostname} toujours ${d.status}`,
    ...plan,
    deadline,
    output: ctx.output,
    remedy: `Vérifie les enregistrements chez ton fournisseur DNS, puis relance \`basalte domains check ${first.hostname} --wait\`.`,
  })

export class DomainsListCommand extends ProjectCommand {
  constructor() {
    super({
      name: "domains list",
      effect: "read",
      summary: "Liste les domaines du projet : nom, état, ce qu'il sert, certificat (GET …/domains).",
      examples: ["basalte domains list --project mon-site", "basalte domains list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: Domain[] }} */ (await this.client(ctx, values).domains())
    ctx.output.list(page, page.data.map((d) => [d.hostname, d.status, targetOf(d), `certificat ${certificateOf(d)}`]), "")
    return EXIT.ok
  }
}

export class DomainsGetCommand extends ProjectCommand {
  constructor() {
    super({
      name: "domains get",
      effect: "read",
      summary: "Montre un domaine : état, ce qu'il sert, certificat, et les enregistrements DNS à poser (GET …/domains/{domaine}).",
      args: DOMAIN,
      examples: ["basalte domains get exemple.ch --project mon-site", "basalte domains get exemple.ch --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const domain = this.need(values, "domaine")
    showDomain(ctx, /** @type {Domain} */ (await this.client(ctx, values).domain(domain)))
    return EXIT.ok
  }
}

export class DomainsAddCommand extends ProjectCommand {
  constructor() {
    super({
      name: "domains add",
      effect: "write",
      summary: "Ajoute un domaine au projet et écrit les enregistrements DNS à créer chez ton fournisseur (POST …/domains).",
      args: [{ name: "nom", description: "le nom de domaine, par exemple exemple.ch ou www.exemple.ch" }],
      options: {
        www: { type: "boolean", description: "domaine racine : ajoute aussi www. en redirection permanente vers lui" },
        "redirect-to": { type: "string", description: "redirige vers un autre domaine de ce projet au lieu de servir le site" },
        status: REDIRECT_STATUS,
        branch: { type: "string", description: "sert la dernière version de cette branche au lieu de la production" },
        ...WAIT_OPTIONS,
      },
      examples: [
        "basalte domains add exemple.ch --www --project mon-site",
        "basalte domains add ancien.ch --redirect-to exemple.ch --status 301",
        "basalte domains add essai.exemple.ch --branch develop --wait --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const hostname = this.need(values, "nom")
    const plan = waitPlan(values, WAIT)
    const body = { hostname, ...(values.www ? { withWww: true } : {}), ...targetBody(values) }
    const client = this.client(ctx, values)
    const added = /** @type {{ data: Domain[] }} */ (await withKeyRemedy(client.addDomain(body)))
    const { output } = ctx
    if (!output.json) {
      output.stdout.write(`${dnsTable(added.data).join("\n")}\n`)
      output.info(`Crée ces enregistrements chez ton fournisseur DNS, puis lance \`basalte domains check ${hostname}\`.`)
    }
    if (!values.wait) {
      output.result(added)
      return EXIT.ok
    }
    const deadline = plan.deadline()
    /** @type {Domain[]} */
    const verified = []
    for (const domain of added.data) verified.push(await waitVerified(ctx, client, domain, plan, deadline))
    if (!output.json) output.info(`${verified.map((d) => d.hostname).join(" et ")} vérifié${verified.length > 1 ? "s" : ""}.`)
    output.result({ data: verified })
    return EXIT.ok
  }
}

export class DomainsCheckCommand extends ProjectCommand {
  constructor() {
    super({
      name: "domains check",
      effect: "write",
      summary:
        "Relance tout de suite la vérification DNS et TLS d'un domaine et montre chaque enregistrement (POST …/domains/{domaine}/check). Code 0 si le domaine est vérifié, 1 sinon.",
      args: DOMAIN,
      options: WAIT_OPTIONS,
      examples: ["basalte domains check exemple.ch --project mon-site", "basalte domains check exemple.ch --wait --timeout 1800"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const ref = this.need(values, "domaine")
    const plan = waitPlan(values, WAIT)
    const client = this.client(ctx, values)
    let domain = /** @type {Domain} */ (await withKeyRemedy(client.checkDomain(ref)))
    if (values.wait) domain = await waitVerified(ctx, client, domain, plan, plan.deadline())
    showDomain(ctx, domain)
    return domain.status === "verified" ? EXIT.ok : EXIT.error
  }
}

export class DomainsSetCommand extends ProjectCommand {
  constructor() {
    super({
      name: "domains set",
      effect: "write",
      summary: "Change ce que sert un domaine : le site (--site), une branche (--branch) ou une redirection (--redirect-to) (PATCH …/domains/{domaine}).",
      args: DOMAIN,
      options: {
        site: { type: "boolean", description: "sert le site en production" },
        branch: { type: "string", description: "sert la dernière version de cette branche" },
        "redirect-to": { type: "string", description: "redirige vers un autre domaine de ce projet" },
        status: REDIRECT_STATUS,
      },
      examples: ["basalte domains set www.exemple.ch --redirect-to exemple.ch", "basalte domains set essai.exemple.ch --site"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const ref = this.need(values, "domaine")
    if (!values.site && values["redirect-to"] === undefined && values.branch === undefined)
      throw usageError("Donne la cible : --site, --branch ou --redirect-to.", `Lance \`basalte ${this.name} --help\`.`)
    const body = targetBody(values)
    const domain = /** @type {Domain} */ (await withKeyRemedy(this.client(ctx, values).changeDomain(ref, body)))
    ctx.output.done(domain, `${domain.hostname} sert maintenant : ${targetOf(domain)}.`)
    return EXIT.ok
  }
}

export class DomainsRemoveCommand extends ProjectCommand {
  constructor() {
    super({
      name: "domains remove",
      effect: "destructive",
      summary: "Retire un domaine du projet : le site ne répond plus sur ce nom (DELETE …/domains/{domaine}).",
      args: DOMAIN,
      options: { yes: YES },
      examples: ["basalte domains remove ancien.exemple.ch --project mon-site", "basalte domains remove ancien.exemple.ch --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const ref = this.need(values, "domaine")
    const client = this.client(ctx, values)
    await confirm(ctx, values, `Retirer ${ref} du projet ? Le site ne répondra plus sur ${ref}.`, this.name)
    const done = /** @type {{ id: string, deleted: true }} */ (await withKeyRemedy(client.removeDomain(ref)))
    ctx.output.done(done, `${ref} retiré.`)
    return EXIT.ok
  }
}
