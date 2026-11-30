import { appendFileSync } from "node:fs"
import { resolve } from "node:path"

import { createClient, DEFAULT_API } from "../api.js"
import { Command } from "../command.js"
import { deploy } from "../deploy.js"
import { usageError } from "../errors.js"
import { metaOf } from "../meta.js"
import { outputLines, requireToken } from "../token.js"

export class DeployCommand extends Command {
  constructor() {
    super({
      name: "deploy",
      effect: "write",
      summary: "Construit le projet et le déploie sur Déploiements ; suit le journal jusqu'à l'état final.",
      options: {
        project: { type: "string", description: "identifiant, slug ou nom du projet", env: "BASALTE_PROJECT" },
        prod: { type: "boolean", description: "déploie en production (sinon en preview)" },
        branch: { type: "string", description: "branche montrée dans la console (défaut : GitHub Actions, puis Git)", env: "BASALTE_BRANCH" },
        cwd: { type: "string", description: "dossier du projet, celui qui contient package.json (défaut : .)" },
        api: { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API" },
      },
      examples: ["basalte deploy --project mon-site", "basalte deploy --project mon-site --prod --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { env, output } = ctx
    const project = /** @type {string | undefined} */ (values.project) ?? env.BASALTE_PROJECT
    if (!project) throw usageError("Indique le projet : --project <projet> ou BASALTE_PROJECT.")
    const { token } = requireToken(env)
    // Les commandes de GitHub Actions se lisent sur stdout : le masque passe avant toute autre ligne.
    const inActions = env.GITHUB_ACTIONS === "true"
    const mask = (/** @type {string} */ value) => output.stdout.write(`::add-mask::${value}\n`)
    if (inActions) mask(token)

    const root = resolve(ctx.cwd, /** @type {string | undefined} */ (values.cwd) ?? ".")
    const branch = /** @type {string | undefined} */ (values.branch)
    const result = await deploy({
      client: createClient({ api: /** @type {string | undefined} */ (values.api) ?? env.BASALTE_API ?? DEFAULT_API, token, project, trace: output.trace }),
      root,
      production: values.prod === true,
      meta: metaOf(branch ? { ...env, BASALTE_BRANCH: branch } : env, root),
      print: (line) => output.info(line),
      ...(inActions ? { mask } : {}),
    })
    if (env.GITHUB_OUTPUT)
      appendFileSync(env.GITHUB_OUTPUT, outputLines({ url: result.url, deployment: result.id, status: result.status }))
    output.result({ deployment: result.id, url: result.url, status: result.status, ok: result.ok }, result.url)
    return result.ok ? 0 : 1
  }
}
