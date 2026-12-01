// Familles `status channels` et `status inbound` : les canaux d'alerte et les alertes entrantes de Surveillance,
// `/api/v1/status/channels…` et `/api/v1/status/inbound…` (routes : `convex/status/api.ts` du module `id`, formes :
// `shared/status/apiAlertSchemas.ts`). Trois secrets : le secret de signature d'un webhook, l'adresse et le secret
// d'une alerte entrante. L'API ne les rend qu'à la création ou à la rotation : la CLI les écrit alors sur stdout (et
// dans `--json`), jamais dans `--debug`. La cible d'un canal Slack, Teams ou ntfy vaut aussi un mot de passe : elle
// passe par l'entrée standard (`--target-stdin`) pour rester hors de l'historique du shell, et la CLI ne la répète pas.

import { ApiCommand, DeleteCommand, idArg, paging } from "../api-command.js"
import { stringOf } from "../command.js"
import { EXIT, usageError } from "../errors.js"
import { allOf, defined, intOf, switchOf } from "../options.js"
import { confirm, readStdin, YES } from "../stdin.js"
import { zurich } from "../format.js"

/**
 * @typedef {{ id: string, name: string, kind: string, target: string, verified: boolean, reminder_hours: number,
 *   signed: boolean, monitor_count: number }} Channel
 * @typedef {{ id: string, event: string, title: string, status: string, attempts: number, created_at: string | null,
 *   sent_at: string | null, last_error: string | null }} Delivery
 * @typedef {{ id: string, name: string, status: string, format?: string, trial: boolean, signed: boolean, level: string,
 *   min_duration_seconds: number, quiet_seconds: number, channel_ids: string[] }} Inbound
 * @typedef {Inbound & { open_alerts: { title: string, first_at: string | null, last_at: string | null }[],
 *   messages: { at: string | null, http_status: number, outcome: string, reason: string | null, firing: number,
 *   resolved: number, titles: string[] }[] }} InboundDetail
 * @typedef {{ id: string | null, message: string, secret?: string, hook_url?: string }} Outcome
 */

/**
 * Ce que l'API ne rend qu'une fois : sur stdout, une valeur par ligne, avec l'avertissement sur stderr. Sans secret
 * (canal e-mail, rotation qui retire la signature), l'identifiant, ou la phrase seule.
 * @param {import("../command.js").Context} ctx
 * @param {Outcome} created
 * @param {string} [fallback] ce que stdout porte sans secret
 */
function printOnce(ctx, created, fallback) {
  const once = [created.hook_url, created.secret].filter((value) => value !== undefined)
  if (!ctx.output.json) {
    const warning = created.hook_url
      ? created.secret
        ? "Adresse et secret ci-dessous : ils ne seront plus montrés, garde-les maintenant."
        : "Adresse ci-dessous : elle ne sera plus montrée, garde-la maintenant."
      : "Secret ci-dessous : il ne sera plus montré, garde-le maintenant."
    ctx.output.info(once.length ? `${created.message} ${warning}` : created.message)
  }
  ctx.output.result(created, once.length ? once.join("\n") : fallback)
}

// --- Canaux ---

const CHANNEL_ID = idArg("identifiant du canal (`basalte status channels list`)")

export class ChannelsListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status channels list",
      effect: "read",
      summary: "Liste les canaux d'alerte : type, confirmation, signature, nom, cible masquée, moniteurs (GET /api/v1/status/channels).",
      examples: ["basalte status channels list", "basalte status channels list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const list = /** @type {{ data: Channel[] }} */ (await this.http(ctx, values)("/channels"))
    const rows = list.data.map((c) => [c.id, c.kind, c.verified ? "" : "à confirmer", c.signed ? "signé" : "", c.name, c.target, `${c.monitor_count} moniteur${c.monitor_count > 1 ? "s" : ""}`])
    ctx.output.list(list, rows, "")
    return EXIT.ok
  }
}

/** Plus long qu'une adresse de webhook (2 048) : au-delà, ce n'est pas une cible. */
const MAX_STDIN_BYTES = 4096

/**
 * Une valeur lue sur l'entrée standard, sans le saut de ligne final.
 * @param {import("../command.js").Context} ctx
 * @param {string} what « la cible », « le jeton »
 */
async function stdinValue(ctx, what) {
  if (ctx.stdin.isTTY && !ctx.output.json) ctx.output.info(`Colle ${what}, puis Entrée et Ctrl-D (Ctrl-Z sous Windows).`)
  const value = (await readStdin(ctx.stdin, MAX_STDIN_BYTES, "Valeur trop longue (4 Ko au plus).")).replace(/\r?\n$/, "")
  if (!value) throw usageError(`Rien sur l'entrée standard : passe ${what} par un tube.`)
  return value
}

export class ChannelsAddCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status channels add",
      effect: "write",
      summary:
        "Crée un canal d'alerte et écrit son identifiant ; un webhook écrit son secret de signature, montré cette fois seulement (POST /api/v1/status/channels).",
      options: {
        name: { type: "string", description: "nom, 100 caractères au plus" },
        kind: { type: "string", description: "email, ntfy, slack, teams ou webhook" },
        target: { type: "string", description: "adresse e-mail, sujet ntfy (https://ntfy.sh/…) ou URL du webhook ; pour Slack, Teams et ntfy, préfère --target-stdin" },
        "target-stdin": { type: "boolean", description: "lit la cible sur l'entrée standard : elle reste hors de l'historique du shell", mcp: false },
        "token-stdin": { type: "boolean", description: "ntfy : lit le jeton d'accès au sujet sur l'entrée standard, jamais rendu", mcp: false },
      },
      examples: [
        "basalte status channels add --name Astreinte --kind email --target astreinte@exemple.ch",
        "doppler secrets get SLACK_WEBHOOK --plain | basalte status channels add --name Slack --kind slack --target-stdin",
        "basalte status channels add --name CI --kind webhook --target https://ci.exemple.ch/hooks/status --json",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const name = this.need(values, "name")
    const kind = this.need(values, "kind")
    const target = stringOf(values.target)
    if ((target === undefined) === !values["target-stdin"]) throw usageError("Donne la cible par --target ou par --target-stdin, l'un des deux.", `Lance \`basalte ${this.name} --help\`.`)
    if (values["target-stdin"] && values["token-stdin"]) throw usageError("Une seule valeur sur l'entrée standard : --target-stdin ou --token-stdin.")
    const http = this.http(ctx, values)
    const body = {
      name,
      kind,
      target: target ?? (await stdinValue(ctx, "la cible")),
      ...(values["token-stdin"] ? { token: await stdinValue(ctx, "le jeton") } : {}),
    }
    // Rejouée après une panne, la création ferait un second canal au secret perdu : seul un 429 se rejoue.
    const created = /** @type {Outcome} */ (await http("/channels", { method: "POST", json: body, retry: "refused" }))
    printOnce(ctx, created, created.id ?? "")
    return EXIT.ok
  }
}

export const channelsRemove = () =>
  new DeleteCommand("status", { name: "status channels remove", path: "/channels", what: "le canal", list: "status channels list" })

export class ChannelsTestCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status channels test",
      effect: "write",
      summary: "Envoie une vraie alerte de test sur un canal et dit où elle part (POST /api/v1/status/channels/{id}/test).",
      args: CHANNEL_ID,
      examples: ["basalte status channels test <id>", "basalte status channels test <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const http = this.http(ctx, values)
    const channel = /** @type {{ data: Channel[] }} */ (await http("/channels")).data.find((c) => c.id === id)
    // Rejoué après une panne, l'essai enverrait une seconde alerte : seul un 429 se rejoue.
    const done = /** @type {Outcome} */ (await http(`/channels/${encodeURIComponent(id)}/test`, { method: "POST", retry: "refused" }))
    ctx.output.done(done, channel ? `${done.message} Destinataire : ${channel.kind} ${channel.target}.` : done.message)
    return EXIT.ok
  }
}

export class ChannelsDeliveriesCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status channels deliveries",
      effect: "read",
      summary: "Liste les alertes envoyées sur un canal : date, état, événement, essais, erreur, titre (GET /api/v1/status/channels/{id}/deliveries).",
      args: CHANNEL_ID,
      options: { status: { type: "string", description: "pending, sent ou failed" }, ...paging("cursor") },
      examples: ["basalte status channels deliveries <id>", "basalte status channels deliveries <id> --status failed --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const query = { status: stringOf(values.status), limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {{ data: Delivery[], has_more: boolean, next_cursor: string | null }} */ (
      await this.http(ctx, values)(`/channels/${encodeURIComponent(id)}/deliveries`, { query })
    )
    const rows = page.data.map((d) => [d.id, zurich(d.created_at) ?? "", d.status, d.event, `${d.attempts} essai${d.attempts > 1 ? "s" : ""}`, d.last_error ?? "", d.title])
    ctx.output.list(page, rows, "--cursor")
    return EXIT.ok
  }
}

// --- Alertes entrantes ---

const INBOUND_ID = idArg("identifiant de l'alerte entrante (`basalte status inbound list`)")

/** Le chemin d'une alerte entrante. @param {string} id */
const inboundPath = (id) => `/inbound/${encodeURIComponent(id)}`

export class InboundListCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status inbound list",
      effect: "read",
      summary: "Liste les alertes entrantes : état, essai ou en service, signature, niveau, délai, nom ; jamais l'adresse (GET /api/v1/status/inbound).",
      examples: ["basalte status inbound list", "basalte status inbound list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const list = /** @type {{ data: Inbound[] }} */ (await this.http(ctx, values)("/inbound"))
    const rows = list.data.map((i) => [i.id, i.status, i.trial ? "essai" : "en service", i.signed ? "signée" : "", i.level, `${i.min_duration_seconds} s`, i.name])
    ctx.output.list(list, rows, "")
    return EXIT.ok
  }
}

export class InboundGetCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status inbound get",
      effect: "read",
      summary: "Montre une alerte entrante, ses alertes ouvertes et ses derniers messages reçus ; jamais l'adresse ni le secret (GET /api/v1/status/inbound/{id}).",
      args: INBOUND_ID,
      examples: ["basalte status inbound get <id>", "basalte status inbound get <id> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const i = /** @type {InboundDetail} */ (await this.http(ctx, values)(inboundPath(this.need(values, "id"))))
    const more = [
      ...i.open_alerts.map((a) => `En cours depuis ${zurich(a.first_at) ?? "?"} : ${a.title}`),
      ...i.messages.map((m) => `${zurich(m.at) ?? ""}  HTTP ${m.http_status}  ${m.outcome}${m.reason ? ` (${m.reason})` : ""}  ${m.firing} en alerte, ${m.resolved} résolues${m.titles.length ? `  ${m.titles.join(", ")}` : ""}`),
    ]
    ctx.output.fields(
      i,
      [
        ["Identifiant", i.id],
        ["Nom", i.name],
        ["État", i.status],
        ["Format", i.format === "glitchtip" ? "GlitchTip" : i.format === "generic" ? "générique" : i.format],
        ["Mode", i.trial ? "essai : n'ouvre pas de panne" : "en service"],
        ["Signature", i.signed ? "oui" : "non"],
        ["Niveau", i.level],
        ["Délai", `${i.min_duration_seconds} s avant la panne`],
        ["Silence", i.format === "glitchtip" ? `${i.quiet_seconds} s sans message clôt l'alerte` : undefined],
        ["Canaux", i.channel_ids],
      ],
      more,
    )
    return EXIT.ok
  }
}

const LEVEL = /** @type {import("../command.js").OptionSpec} */ ({ type: "string", description: "niveau publié pendant une alerte : partial_outage (défaut) ou degraded_performance" })
const MIN_DURATION = /** @type {import("../command.js").OptionSpec} */ ({ type: "string", description: "secondes avant d'ouvrir la panne, de 0 à 3600 (défaut : 60)" })
const QUIET = /** @type {import("../command.js").OptionSpec} */ ({ type: "string", description: "glitchtip : secondes sans message qui closent une alerte (GlitchTip n'envoie pas de résolution), de 300 à 604800 (défaut : 900)" })
const CHANNEL = /** @type {import("../command.js").OptionSpec} */ ({ type: "string", multiple: true, description: "canal d'alerte (`basalte status channels list`) ; répétable" })

export class InboundAddCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status inbound add",
      effect: "write",
      summary: "Crée une alerte entrante, en essai, et écrit son adresse (et son secret avec --signed), montrés cette fois seulement (POST /api/v1/status/inbound).",
      options: {
        name: { type: "string", description: "nom, 100 caractères au plus" },
        format: { type: "string", description: "format des messages reçus : generic (défaut) ou glitchtip, qui ne signe pas" },
        "channel-id": CHANNEL,
        signed: { type: "boolean", description: "tire un secret Standard Webhooks (whsec_…) pour signer les messages" },
        level: LEVEL,
        "min-duration-seconds": MIN_DURATION,
        "quiet-seconds": QUIET,
        "core-project-id": { type: "string", description: "projet de Basalte auquel relier l'alerte" },
      },
      examples: ["basalte status inbound add --name Grafana --signed", "basalte status inbound add --name Erreurs --format glitchtip", "basalte status inbound add --name Outil --level degraded_performance --channel-id <canal> --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = {
      name: this.need(values, "name"),
      ...defined({
        format: stringOf(values.format),
        channel_ids: allOf(values, "channel-id"),
        signed: values.signed ? true : undefined,
        level: stringOf(values.level),
        min_duration_seconds: intOf(values, "min-duration-seconds"),
        quiet_seconds: intOf(values, "quiet-seconds"),
        core_project_id: stringOf(values["core-project-id"]),
      }),
    }
    // Rejouée après une panne, la création ferait une seconde alerte à l'adresse perdue : seul un 429 se rejoue.
    printOnce(ctx, /** @type {Outcome} */ (await this.http(ctx, values)("/inbound", { method: "POST", json: body, retry: "refused" })))
    return EXIT.ok
  }
}

export class InboundUpdateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status inbound update",
      effect: "write",
      summary: "Change une alerte entrante, la met en service ou en pause ; un champ absent ne change pas (PATCH /api/v1/status/inbound/{id}).",
      args: INBOUND_ID,
      options: {
        name: { type: "string", description: "nom, 100 caractères au plus" },
        "channel-id": { ...CHANNEL, description: "canal d'alerte ; répétable, remplace la liste" },
        level: LEVEL,
        "min-duration-seconds": MIN_DURATION,
        "quiet-seconds": QUIET,
        live: { type: "boolean", description: "fin de l'essai : les alertes suivantes ouvrent de vraies pannes" },
        pause: { type: "boolean", description: "met l'alerte en pause" },
        resume: { type: "boolean", description: "reprend une alerte en pause" },
      },
      examples: ["basalte status inbound update <id> --live", "basalte status inbound update <id> --min-duration-seconds 120 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const body = this.changes(
      defined({
        name: stringOf(values.name),
        channel_ids: allOf(values, "channel-id"),
        level: stringOf(values.level),
        min_duration_seconds: intOf(values, "min-duration-seconds"),
        quiet_seconds: intOf(values, "quiet-seconds"),
        live: values.live ? true : undefined,
        paused: switchOf(values, "pause", "resume"),
      }),
    )
    const done = /** @type {Outcome} */ (await this.http(ctx, values)(inboundPath(id), { method: "PATCH", json: body }))
    ctx.output.done(done, done.message)
    return EXIT.ok
  }
}

export class InboundRotateCommand extends ApiCommand {
  constructor() {
    super("status", {
      name: "status inbound rotate",
      effect: "destructive",
      summary:
        "Change l'adresse ou le secret d'une alerte entrante et écrit les nouveaux, montrés cette fois seulement ; les anciens cessent aussitôt de marcher (POST /api/v1/status/inbound/{id}/rotate).",
      args: INBOUND_ID,
      options: {
        address: { type: "boolean", description: "nouvelle adresse : l'ancienne cesse aussitôt de répondre" },
        secret: { type: "string", description: "new (nouveau secret) ou none (plus de signature)" },
        yes: YES,
      },
      examples: ["basalte status inbound rotate <id> --address --secret new", "basalte status inbound rotate <id> --secret none --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const secret = stringOf(values.secret)
    if (!values.address && secret === undefined) throw usageError("Donne --address, --secret new|none, ou les deux.", `Lance \`basalte ${this.name} --help\`.`)
    if (secret !== undefined && secret !== "new" && secret !== "none") throw usageError(`--secret attend new ou none (reçu : ${secret}).`)
    const http = this.http(ctx, values)
    const gone = [values.address ? "l'adresse actuelle" : "", secret ? "le secret actuel" : ""].filter(Boolean).join(" et ")
    await confirm(ctx, values, `Changer ${gone} de l'alerte ${id} ? Ton outil sera refusé tant qu'il garde l'ancien réglage.`, this.name)
    // Rejouée après une panne, la rotation tirerait d'autres valeurs que celles perdues : seul un 429 se rejoue.
    const body = { ...(values.address ? { address: true } : {}), ...(secret ? { secret } : {}) }
    const rotated = /** @type {Outcome} */ (await http(`${inboundPath(id)}/rotate`, { method: "POST", json: body, retry: "refused" }))
    printOnce(ctx, rotated)
    return EXIT.ok
  }
}

export const inboundRemove = () =>
  new DeleteCommand("status", { name: "status inbound remove", path: "/inbound", what: "l'alerte entrante", list: "status inbound list" })
