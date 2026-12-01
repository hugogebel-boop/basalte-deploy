// Famille `projects` : les projets de Déploiements, `/api/v1/host/projects…` (routes : `convex/host/api.ts` du module
// `id`, formes : `shared/host/manage.ts` et `project.ts`). Créer et régler demandent une clé d'accès complet ;
// supprimer aussi, avec le slug recopié dans `confirm`, comme dans la console.

import { ApiCommand, ProjectCommand, typedConfirmation, typedOptions, withKeyRemedy } from "../api-command.js"
import { stringOf } from "../command.js"
import { EXIT, usageError } from "../errors.js"
import { defined } from "../options.js"

/**
 * @typedef {{ id: string, name: string, slug: string, framework: string | null, rootDirectory: string | null,
 *   installCommand: string | null, buildCommand: string | null, outputDirectory: string | null,
 *   nodeVersion: string | null, productionBranch: string | null }} Settings
 */

const FRAMEWORKS = "nextjs, astro, tanstack-start, vite, sveltekit, nuxt, react-router, hgdc-docs, static ou other"

/** Les réglages de build en options, aux noms de l'API en kebab-case (`--build-command` pour `buildCommand`). */
const SETTINGS = /** @type {import("../api-command.js").Options} */ ({
  framework: { type: "string", description: FRAMEWORKS },
  "node-version": { type: "string", description: "22.x ou 24.x" },
  "root-directory": { type: "string", description: "dossier qui contient package.json, depuis la racine du dépôt" },
  "install-command": { type: "string", description: "commande d'installation ; vide : celle du framework" },
  "build-command": { type: "string", description: "commande de build ; vide : celle du framework" },
  "output-directory": { type: "string", description: "dossier publié ; vide : celui du framework" },
})

/** Le corps : seulement les options données. @param {import("../command.js").Values} values */
const settingsBody = (values) =>
  defined({
    framework: stringOf(values.framework),
    nodeVersion: stringOf(values["node-version"]),
    rootDirectory: stringOf(values["root-directory"]),
    installCommand: stringOf(values["install-command"]),
    buildCommand: stringOf(values["build-command"]),
    outputDirectory: stringOf(values["output-directory"]),
  })

/** Les réglages d'un projet, une ligne par champ. @param {import("../command.js").Context} ctx @param {Settings} p */
const showSettings = (ctx, p) =>
  ctx.output.fields(p, [
    ["Identifiant", p.id],
    ["Slug", p.slug],
    ["Nom", p.name],
    ["Framework", p.framework],
    ["Dossier racine", p.rootDirectory],
    ["Installation", p.installCommand],
    ["Build", p.buildCommand],
    ["Dossier publié", p.outputDirectory],
    ["Node", p.nodeVersion],
    ["Branche de production", p.productionBranch],
  ])

export class ProjectsListCommand extends ApiCommand {
  constructor() {
    super("host", {
      name: "projects list",
      effect: "read",
      summary: "Liste les projets de Déploiements que la clé voit (GET /api/v1/host/projects).",
      examples: ["basalte projects list", "basalte projects list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: { id: string, slug: string, name: string, productionDeploymentId: string | null }[] }} */ (
      await this.http(ctx, values)("/projects")
    )
    ctx.output.list(page, page.data.map((p) => [p.slug, p.id, p.name, p.productionDeploymentId ?? "pas en ligne"]), "")
    return EXIT.ok
  }
}

export class ProjectsGetCommand extends ProjectCommand {
  constructor() {
    super({
      name: "projects get",
      effect: "read",
      summary: "Montre les réglages de build d'un projet : framework, dossiers, commandes, Node, branche de production (GET /api/v1/host/projects/{projet}).",
      examples: ["basalte projects get --project mon-site", "basalte projects get --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    showSettings(ctx, /** @type {Settings} */ (await this.client(ctx, values).settings()))
    return EXIT.ok
  }
}

export class ProjectsCreateCommand extends ApiCommand {
  constructor() {
    super("host", {
      name: "projects create",
      effect: "write",
      summary: "Crée un projet de Déploiements et écrit son slug ; il se déploie par la CLI tant qu'aucun dépôt n'est relié (POST /api/v1/host/projects).",
      args: [{ name: "nom", description: "le nom du projet ; le slug en est tiré par l'API" }],
      options: { ...SETTINGS, "node-version": { type: "string", description: "22.x ou 24.x (défaut : 24.x)" } },
      examples: ["basalte projects create \"Mon site\" --framework astro", "basalte projects create Docs --framework hgdc-docs --node-version 22.x --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const name = this.need(values, "nom")
    this.need(values, "framework")
    const body = { name, nodeVersion: "24.x", ...settingsBody(values) }
    // Rejouée après une panne, la création ferait un second projet : seul un 429 se rejoue.
    const created = /** @type {Settings} */ (await withKeyRemedy(this.http(ctx, values)("/projects", { method: "POST", json: body, retry: "refused" })))
    if (!ctx.output.json) ctx.output.info(`Projet ${created.slug} créé. Pour déployer depuis ce dossier : \`basalte link --project ${created.slug}\`, puis \`basalte deploy\`.`)
    ctx.output.result(created, created.slug)
    return EXIT.ok
  }
}

export class ProjectsUpdateCommand extends ProjectCommand {
  constructor() {
    super({
      name: "projects update",
      effect: "write",
      summary: "Change le nom et les réglages de build du projet ; une option absente garde sa valeur (PATCH /api/v1/host/projects/{projet}).",
      options: { name: { type: "string", description: "nouveau nom (le slug ne change pas)" }, ...SETTINGS },
      examples: ["basalte projects update --project mon-site --build-command \"npm run build:site\"", "basalte projects update --node-version 22.x --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const body = { ...defined({ name: stringOf(values.name) }), ...settingsBody(values) }
    if (!Object.keys(body).length) throw usageError("Rien à changer : donne au moins une option.", `Lance \`basalte ${this.name} --help\`.`)
    const saved = /** @type {Settings} */ (await withKeyRemedy(this.client(ctx, values).updateProject(body)))
    ctx.output.done(saved, `${saved.slug} mis à jour.`)
    return EXIT.ok
  }
}

export class ProjectsDeleteCommand extends ProjectCommand {
  constructor() {
    super({
      name: "projects delete",
      effect: "destructive",
      summary:
        "Supprime le projet, ses déploiements, ses domaines, ses variables et ses clés de dépôt, sans retour possible (DELETE /api/v1/host/projects/{projet}). Dans un terminal, tu recopies le slug ; ailleurs, --yes et --confirm <slug>.",
      options: typedOptions("le slug du projet"),
      examples: ["basalte projects delete --project mon-site", "basalte projects delete --project mon-site --confirm mon-site --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    /** @type {import("../api.js").Client | undefined} */
    let client
    const slug = await typedConfirmation(ctx, values, {
      command: this.name,
      what: "un projet",
      label: "le slug du projet",
      mismatch: "Slug différent",
      usage: `basalte ${this.name} --project <projet> --confirm <slug> --yes`,
      read: async () => {
        client = this.client(ctx, values)
        const project = /** @type {Settings} */ (await client.settings())
        return {
          expected: project.slug,
          warning: `Supprimer ${project.name} (${project.slug}) : ses déploiements, ses domaines, ses variables et ses clés de dépôt partent avec lui. Rien ne les rendra.`,
        }
      },
    })
    client ??= this.client(ctx, values)
    // Le serveur compare `confirm` au slug du projet : un slug faux est refusé, rien n'est supprimé.
    const done = /** @type {{ id: string, deleted: true }} */ (await withKeyRemedy(client.removeProject(slug)))
    ctx.output.done(done, `Projet ${slug} supprimé.`)
    return EXIT.ok
  }
}
