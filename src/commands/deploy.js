import { appendFileSync } from "node:fs"
import { resolve } from "node:path"

import { createClient, DEFAULT_API } from "../api.js"
import { organizationOf } from "../api-command.js"
import { Command, stringOf } from "../command.js"
import { deploy } from "../deploy.js"
import { resolveProject } from "../link.js"
import { metaOf } from "../meta.js"
import { outputLines, requireToken } from "../token.js"

export class DeployCommand extends Command {
  constructor() {
    super({
      name: "deploy",
      effect: "write",
      summary: "Construit le projet et le déploie sur Déploiements ; suit le journal jusqu'à l'état final.",
      options: {
        project: { type: "string", description: "identifiant, slug ou nom du projet, à défaut celui de `basalte link`", env: "BASALTE_PROJECT" },
        prod: { type: "boolean", description: "déploie en production (sinon en preview)" },
        branch: { type: "string", description: "branche montrée dans la console (défaut : GitHub Actions, puis Git)", env: "BASALTE_BRANCH" },
        cwd: { type: "string", description: "dossier du projet, celui qui contient package.json (défaut : .)" },
        api: { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API" },
        org: { type: "string", description: "organisation d'un jeton personnel (défaut : BASALTE_ORG, le lien du dossier, puis `basalte switch`)", env: "BASALTE_ORG" },
      },
      examples: ["basalte deploy --project mon-site", "basalte deploy --project mon-site --prod --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { env, output } = ctx
    const root = resolve(ctx.cwd, stringOf(values.cwd) ?? ".")
    const api = stringOf(values.api) ?? env.BASALTE_API ?? DEFAULT_API
    // Le lien se cherche depuis le dossier du projet : `--cwd site` lit `site/.basalte/project.json`.
    const project = resolveProject(ctx, { flag: stringOf(values.project), dir: root, api, name: this.name })
    const { token } = requireToken(env)
    // Les commandes de GitHub Actions se lisent sur stdout : le masque passe avant toute autre ligne.
    const inActions = env.GITHUB_ACTIONS === "true"
    const mask = (/** @type {string} */ value) => output.stdout.write(`::add-mask::${value}\n`)
    if (inActions) mask(token)

    const branch = stringOf(values.branch)
    const result = await deploy({
      client: createClient({ api, token, project, trace: output.trace, ...organizationOf({ ...ctx, cwd: root }, values, token) }),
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
