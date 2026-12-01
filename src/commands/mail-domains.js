// Domaines d'envoi d'E-mails : `/api/v1/mail/domains…` (contrat : `key.openapi.json` du module, formes :
// `shared/mail/schemas/api.ts`). `<domaine>` accepte l'identifiant ou le nom. Toutes ces routes demandent une clé
// d'E-mails d'accès complet : une clé d'envoi reçoit 403. Même parcours que la famille `domains` de Déploiements :
// table des enregistrements, `verify --wait`, code 1 tant que le domaine n'est pas vérifié.

import { ApiCommand, FULL_KEY, withKeyRemedy } from "../api-command.js"
import { EXIT } from "../errors.js"
import { align } from "../output.js"
import { confirm, YES } from "../stdin.js"
import { pollUntil, waitOptions, waitPlan } from "../wait.js"
import { zurich } from "../format.js"

/**
 * @typedef {{ purpose: "ownership" | "dkim" | "mx" | "spf" | "dmarc", type: string, name: string, value: string,
 *   priority: number | null, required: boolean, status: "pending" | "verified" | "error" }} MailRecord
 * @typedef {{ object: "domain", id: string, name: string, status: "pending" | "verified" | "failed",
 *   records: MailRecord[], provider: string | null, project_id: string | null, test_mode: boolean, error: string | null,
 *   created_at: string, last_checked_at: string | null, verified_at: string | null }} MailDomain
 */

const DOMAIN = [{ name: "domaine", description: "nom du domaine d'envoi ou son identifiant (`basalte mail domains list`)" }]
// Le serveur ne revérifie pas un domaine contrôlé il y a moins de 5 s : 10 s entre deux relances au moins.
const WAIT = { interval: 10, timeout: 600 }

const PURPOSES = { ownership: "propriété", dkim: "DKIM", mx: "MX", spf: "SPF", dmarc: "DMARC" }
const RECORD_STATES = { pending: "en attente", verified: "ok", error: "erreur" }

/**
 * Les enregistrements en table alignée : rôle, type, nom, valeur, priorité (MX), requis ou non, état.
 * @param {MailRecord[]} records
 */
function recordsTable(records) {
  if (!records.length) return []
  const rows = records.map((r) => [
    PURPOSES[r.purpose] ?? r.purpose,
    r.type,
    r.name,
    r.value,
    r.priority === null ? "" : String(r.priority),
    r.required ? "requis" : "facultatif",
    RECORD_STATES[r.status] ?? r.status,
  ])
  return align([["RÔLE", "TYPE", "NOM", "VALEUR", "PRIORITÉ", "REQUIS", "ÉTAT"], ...rows])
}

/** Les champs d'un domaine, puis ses enregistrements. @param {import("../command.js").Context} ctx @param {MailDomain} d */
function showDomain(ctx, d) {
  ctx.output.fields(
    d,
    [
      ["Domaine", d.name],
      ["Identifiant", d.id],
      ["État", d.status],
      ["Erreur", d.error],
      ["Fournisseur DNS", d.provider],
      ["Mode test", d.test_mode ? "oui" : null],
      ["Créé le", zurich(d.created_at)],
      ["Dernier contrôle", zurich(d.last_checked_at)],
      ["Vérifié le", zurich(d.verified_at)],
    ],
    recordsTable(d.records),
  )
}

/** « 3/5 ok » : les enregistrements requis vus posés. @param {MailDomain} d */
const recordsOk = (d) => {
  const required = d.records.filter((r) => r.required)
  return `${required.filter((r) => r.status === "verified").length}/${required.length} requis ok`
}

/** Le chemin d'un domaine. @param {string} ref */
const pathOf = (ref) => `/domains/${encodeURIComponent(ref)}`

export class MailDomainsListCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail domains list",
      effect: "read",
      summary: "Liste les domaines d'envoi et leur état (GET /api/v1/mail/domains).",
      examples: ["basalte mail domains list", "basalte mail domains list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: MailDomain[] }} */ (await withKeyRemedy(this.http(ctx, values)("/domains"), FULL_KEY.mail))
    ctx.output.list(page, page.data.map((d) => [d.name, d.status, recordsOk(d), d.id, d.test_mode ? "mode test" : ""]), "")
    return EXIT.ok
  }
}

export class MailDomainsGetCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail domains get",
      effect: "read",
      summary: "Montre un domaine d'envoi : état, erreur, dates, et les enregistrements DNS avec leur état (GET /api/v1/mail/domains/{domaine}).",
      args: DOMAIN,
      examples: ["basalte mail domains get envoi.exemple.ch", "basalte mail domains get envoi.exemple.ch --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const ref = this.need(values, "domaine")
    showDomain(ctx, /** @type {MailDomain} */ (await withKeyRemedy(this.http(ctx, values)(pathOf(ref)), FULL_KEY.mail)))
    return EXIT.ok
  }
}

export class MailDomainsAddCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail domains add",
      effect: "write",
      summary: "Ajoute un domaine d'envoi et écrit les enregistrements DNS à créer chez ton fournisseur (POST /api/v1/mail/domains).",
      args: [{ name: "nom", description: "le nom de domaine d'envoi, par exemple envoi.exemple.ch" }],
      examples: ["basalte mail domains add envoi.exemple.ch", "basalte mail domains add envoi.exemple.ch --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const name = this.need(values, "nom")
    // Rejoué après une panne, l'ajout répondrait que le domaine existe : seul un 429 se rejoue.
    const call = this.http(ctx, values)("/domains", { method: "POST", json: { name }, retry: "refused" })
    const domain = /** @type {MailDomain} */ (await withKeyRemedy(call, FULL_KEY.mail))
    const { output } = ctx
    if (output.json) output.result(domain)
    else {
      output.stdout.write(`${recordsTable(domain.records).join("\n")}\n`)
      // Mode test de SES (sans clés) : le domaine est vérifié d'office, il n'y a rien à créer.
      output.info(
        domain.status === "verified"
          ? `${domain.name} est déjà vérifié : tu peux envoyer depuis ce domaine.`
          : `Crée ces enregistrements chez ton fournisseur DNS, puis lance \`basalte mail domains verify ${domain.name} --wait\`.`,
      )
    }
    return EXIT.ok
  }
}

export class MailDomainsVerifyCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail domains verify",
      effect: "write",
      summary:
        "Vérifie tout de suite les enregistrements DNS d'un domaine d'envoi et montre l'état de chacun (POST /api/v1/mail/domains/{domaine}/verify). Code 0 si le domaine est vérifié, 1 sinon.",
      args: DOMAIN,
      options: waitOptions("qu'il soit vérifié", WAIT),
      examples: ["basalte mail domains verify envoi.exemple.ch", "basalte mail domains verify envoi.exemple.ch --wait --timeout 1800"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const ref = this.need(values, "domaine")
    const plan = waitPlan(values, WAIT)
    const http = this.http(ctx, values)
    const verify = async () =>
      /** @type {MailDomain} */ (await withKeyRemedy(http(`${pathOf(ref)}/verify`, { method: "POST", retry: "refused" }), FULL_KEY.mail))
    let domain = await verify()
    if (values.wait)
      // « failed » : la préparation du domaine a échoué, une nouvelle vérification n'y change rien.
      domain = await pollUntil({
        first: domain,
        read: verify,
        done: (d) => d.status !== "pending",
        label: (d) => `${d.name} : ${d.status}, ${recordsOk(d)}`,
        late: (d) => `${d.name} toujours ${d.status}`,
        ...plan,
        deadline: plan.deadline(),
        output: ctx.output,
        remedy: `Vérifie les enregistrements chez ton fournisseur DNS, puis relance \`basalte mail domains verify ${ref} --wait\`.`,
      })
    showDomain(ctx, domain)
    return domain.status === "verified" ? EXIT.ok : EXIT.error
  }
}

export class MailDomainsRemoveCommand extends ApiCommand {
  constructor() {
    super("mail", {
      name: "mail domains remove",
      effect: "destructive",
      summary: "Retire un domaine d'envoi : plus aucun e-mail ne part de ce domaine (DELETE /api/v1/mail/domains/{domaine}).",
      args: DOMAIN,
      options: { yes: YES },
      examples: ["basalte mail domains remove envoi.exemple.ch", "basalte mail domains remove envoi.exemple.ch --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const ref = this.need(values, "domaine")
    const http = this.http(ctx, values)
    await confirm(ctx, values, `Retirer le domaine d'envoi ${ref} ? Les e-mails ne pourront plus partir de ce domaine.`, this.name)
    // Rejoué après une panne, le retrait répondrait 404 : seul un 429 se rejoue.
    const done = /** @type {{ id: string, deleted: true }} */ (await withKeyRemedy(http(pathOf(ref), { method: "DELETE", retry: "refused" }), FULL_KEY.mail))
    ctx.output.done(done, `${ref} retiré.`)
    return EXIT.ok
  }
}
