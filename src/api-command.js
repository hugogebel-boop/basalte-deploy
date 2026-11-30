// Mère des commandes qui parlent à l'API par clé d'un module (`host`, `mail`, `status`) : l'option --api, la clé du
// module et le client sous `/api/v1/<module>`. `ProjectCommand` y ajoute le projet de Déploiements (`resolveProject` de link.js) et le
// client de l'API de build. Une fille ne définit que `run`.

import { createClient, createHttp, DEFAULT_API } from "./api.js"
import { Command, stringOf } from "./command.js"
import { resolveProject } from "./link.js"
import { requireToken } from "./token.js"

export class ApiCommand extends Command {
  /**
   * @param {"host" | "mail" | "status"} product
   * @param {ConstructorParameters<typeof Command>[0]} spec
   */
  constructor(product, spec) {
    const api = { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API", mcp: false }
    super({ ...spec, options: { ...spec.options, api: /** @type {import("./command.js").OptionSpec} */ (api) } })
    this.product = product
  }

  /**
   * La clé et l'adresse, lues après la validation des options : une erreur d'usage passe avant. Déploiements lit
   * BASALTE_TOKEN, comme `basalte deploy` ; E-mails et Surveillance, leur variable d'abord.
   * @param {import("./command.js").Context} ctx
   * @param {import("./command.js").Values} values
   */
  access(ctx, values) {
    const { token } = requireToken(ctx.env, this.product === "host" ? undefined : this.product)
    return { token, api: this.apiOf(ctx, values), userAgent: "basalte", trace: ctx.output.trace }
  }

  /** L'adresse de l'API. @param {import("./command.js").Context} ctx @param {import("./command.js").Values} values */
  apiOf(ctx, values) {
    return stringOf(values.api) ?? ctx.env.BASALTE_API ?? DEFAULT_API
  }

  /** Le client du module. @param {import("./command.js").Context} ctx @param {import("./command.js").Values} values */
  http(ctx, values) {
    return createHttp({ ...this.access(ctx, values), base: `/api/v1/${this.product}` })
  }
}

const PROJECT = /** @type {import("./command.js").OptionSpec} */ ({
  type: "string",
  description: "identifiant ou slug du projet, à défaut celui de `basalte link`",
  env: "BASALTE_PROJECT",
})

export class ProjectCommand extends ApiCommand {
  /** @param {ConstructorParameters<typeof Command>[0]} spec */
  constructor(spec) {
    super("host", { ...spec, options: { project: PROJECT, ...spec.options } })
  }

  /** Le client du projet. @param {import("./command.js").Context} ctx @param {import("./command.js").Values} values */
  client(ctx, values) {
    const project = resolveProject(ctx, { flag: stringOf(values.project), dir: ctx.cwd, api: this.apiOf(ctx, values), name: this.name })
    return createClient({ ...this.access(ctx, values), project })
  }
}
