// `basalte logs` : le journal d'un déploiement, lu une fois ou suivi jusqu'à l'état final (`follow` de `logs.js`).
// Texte : une ligne du journal par ligne sur stdout. JSON : une ligne NDJSON par événement, puis l'état final.

import { ProjectCommand } from "../api-command.js"
import { follow, ndjson } from "../logs.js"

/** @typedef {import("../logs.js").State & { status: string }} State */

export class LogsCommand extends ProjectCommand {
  constructor() {
    super({
      name: "logs",
      effect: "read",
      summary: "Écrit le journal d'un déploiement ; avec --follow, le suit jusqu'à l'état final. Code 1 si le déploiement a échoué.",
      args: [{ name: "id", description: "identifiant du déploiement (`basalte deployments list`)" }],
      options: { follow: { type: "boolean", short: "f", description: "suit le journal jusqu'à la fin du build", mcp: false } },
      examples: ["basalte logs <id> --project mon-site", "basalte logs <id> --project mon-site --follow --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const client = this.client(ctx, values)
    const { output } = ctx
    /** @param {string} text @param {import("../logs.js").Event} event */
    const print = (text, event) => output.stdout.write(`${output.json ? JSON.stringify(event) : text}\n`)
    /** @type {State} */
    let state
    if (values.follow) state = /** @type {State} */ (await follow(client, id, { print, all: true }))
    else {
      const response = await client.logs(id, false)
      if (!response.body) throw new Error("Journal sans corps.")
      for await (const event of ndjson(response.body)) if (event.type === "log") print(event.text, event)
      state = /** @type {State} */ (await client.state(id))
    }
    if (output.json) output.result({ type: "state", ...state })
    else output.info(`${state.id} : ${state.status}${state.errorMessage ? ` (${state.errorMessage})` : ""}`)
    return state.status === "error" || state.status === "canceled" ? 1 : 0
  }
}
