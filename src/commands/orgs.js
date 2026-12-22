// `hgdc orgs` et `hgdc switch` : les organisations d'un jeton personnel (`hgdc login` sans `--module`), et
// celle que prennent les commandes sans `--org`.

import { DEFAULT_API } from "../api.js"
import { Command, stringOf } from "../command.js"
import { BasalteError, EXIT } from "../errors.js"
import { fetchMe } from "../me.js"
import { findToken, isPersonal, saveAuth, savedKey } from "../token.js"

const API = /** @type {import("../command.js").OptionSpec} */ ({
  type: "string",
  description: `adresse de l'API (défaut : ${DEFAULT_API})`,
  env: "HGDC_API",
  mcp: false,
})

/** Le jeton personnel, ou une erreur qui dit comment l'obtenir (code 3). @param {NodeJS.ProcessEnv} env */
function personalToken(env) {
  const found = findToken(env)
  if (found && isPersonal(found.token)) return found.token
  throw new BasalteError("auth_missing", "Aucun jeton personnel : cette commande en a besoin.", {
    remedy: "Connecte-toi avec `hgdc login` (sans --module).",
    exit: EXIT.auth,
  })
}

export class OrgsCommand extends Command {
  constructor() {
    super({
      name: "orgs",
      effect: "read",
      summary: "Liste tes organisations (jeton personnel), avec ton rôle ; la marque * est celle que prennent les commandes sans --org.",
      options: { api: API },
      examples: ["hgdc orgs", "hgdc orgs --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const token = personalToken(ctx.env)
    const api = stringOf(values.api) ?? ctx.env.HGDC_API ?? DEFAULT_API
    const me = await fetchMe({ api, token, trace: ctx.output.trace })
    const current = ctx.env.HGDC_ORG || savedKey(ctx.env)?.organization
    const rows = me.organizations.map((org) => ({ ...org, current: org.slug === current || org.id === current }))
    const lines = rows.map(
      (org) => `${org.current ? "*" : " "} ${org.slug.padEnd(24)} ${org.name}  (${org.role}${org.admin ? "" : ", lecture seule pour la CLI"})`,
    )
    ctx.output.result({ data: rows }, rows.length ? lines.join("\n") : "Aucune organisation.")
    return EXIT.ok
  }
}

export class SwitchCommand extends Command {
  constructor() {
    super({
      name: "switch",
      effect: "write",
      summary: "Choisit l'organisation que prennent les commandes sans --org (jeton personnel). Enregistrée dans ~/.config/basalte/auth.json.",
      args: [{ name: "org", description: "slug ou identifiant de l'organisation" }],
      options: { api: API },
      examples: ["hgdc switch kfisa"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const wanted = stringOf(values.org) ?? ""
    const token = personalToken(ctx.env)
    const api = stringOf(values.api) ?? ctx.env.HGDC_API ?? DEFAULT_API
    const me = await fetchMe({ api, token, trace: ctx.output.trace })
    const org = me.organizations.find((o) => o.slug === wanted || o.id === wanted)
    if (!org)
      throw new BasalteError("not_found", `Organisation introuvable parmi les tiennes : ${wanted}.`, {
        remedy: "Lance `hgdc orgs`.",
        exit: EXIT.notFound,
      })
    if (!org.admin)
      throw new BasalteError("forbidden", `Tu n'es pas admin de ${org.name} : la CLI n'y peut rien faire.`, {
        remedy: "Demande à un admin de l'organisation de te donner ce rôle.",
        exit: EXIT.auth,
      })
    const saved = savedKey(ctx.env)
    // Un jeton passé par HGDC_TOKEN n'est pas réécrit dans le fichier : seule l'organisation l'est.
    const file = saveAuth(ctx.env, { token: saved?.token && isPersonal(saved.token) ? saved.token : token, organization: org.slug })
    ctx.output.done({ organization: org.slug, file }, `Organisation par défaut : ${org.name} (${org.slug}).`)
    return EXIT.ok
  }
}
