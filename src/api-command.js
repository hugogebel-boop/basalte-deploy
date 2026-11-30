// Mère des commandes qui parlent à l'API par clé d'un module (`mail`, `status`) : l'option --api, la clé du module
// et le client sous `/api/v1/<module>`. Une fille ne définit que `run`.

import { createHttp, DEFAULT_API } from "./api.js"
import { Command, stringOf } from "./command.js"
import { requireToken } from "./token.js"

export class ApiCommand extends Command {
  /**
   * @param {"mail" | "status"} product
   * @param {ConstructorParameters<typeof Command>[0]} spec
   */
  constructor(product, spec) {
    const api = { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API" }
    super({ ...spec, options: { ...spec.options, api: /** @type {import("./command.js").OptionSpec} */ (api) } })
    this.product = product
  }

  /**
   * Le client du module. La clé se lit ici, après la validation des options : une erreur d'usage passe avant.
   * @param {import("./command.js").Context} ctx
   * @param {import("./command.js").Values} values
   */
  http(ctx, values) {
    const { token } = requireToken(ctx.env, this.product)
    const api = stringOf(values.api) ?? ctx.env.BASALTE_API ?? DEFAULT_API
    return createHttp({ api, token, base: `/api/v1/${this.product}`, userAgent: "basalte" })
  }
}
