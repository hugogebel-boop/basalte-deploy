import { createClient, DEFAULT_API } from "../api.js"
import { Command } from "../command.js"
import { KEY_MODULES, keysByModule, maskToken, missingKey, requireToken } from "../token.js"

/** La seule route qui éprouve une clé : elle est liée à un projet. */
const ROUTE = "GET /api/v1/host/projects/{project}"

export class WhoamiCommand extends Command {
  constructor() {
    super({
      name: "whoami",
      effect: "read",
      summary: `Dit quelle clé est utilisée (masquée) et d'où elle vient. Avec --project, l'éprouve par ${ROUTE} ; sans, aucun appel réseau.`,
      options: {
        project: { type: "string", description: "projet sur lequel éprouver la clé", env: "BASALTE_PROJECT" },
        api: { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API", mcp: false },
      },
      examples: ["basalte whoami", "basalte whoami --project mon-site --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { env, output } = ctx
    const project = /** @type {string | undefined} */ (values.project) ?? env.BASALTE_PROJECT
    if (!project) {
      // Une clé par module trouvé : la première est celle des commandes de Déploiements quand il y en a une.
      const keys = keysByModule(env).map(({ module, token, source }) => ({ module, key: maskToken(token), source }))
      const first = keys[0]
      if (!first) throw missingKey(env)
      const lines = keys.map((k) => `${KEY_MODULES[k.module]} : clé ${k.key}, lue dans ${k.source}.`)
      output.result(
        { key: first.key, source: first.source, verified: false, keys },
        [...lines, "Non éprouvées : --project éprouve la clé de Déploiements."].join("\n"),
      )
      return 0
    }
    const { token, source } = requireToken(env)
    const key = maskToken(token)
    const client = createClient({ api: /** @type {string | undefined} */ (values.api) ?? env.BASALTE_API ?? DEFAULT_API, token, project, trace: output.trace })
    const settings = /** @type {{ id: string, name: string, slug: string }} */ (await client.settings())
    output.result(
      { key, source, verified: true, route: ROUTE, project: { id: settings.id, name: settings.name, slug: settings.slug } },
      `Clé ${key}, lue dans ${source}, acceptée pour le projet ${settings.name} (${settings.slug}) par ${ROUTE}.`,
    )
    return 0
  }
}
