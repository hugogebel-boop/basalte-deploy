// Dépôt GitHub et conservation d'un projet de Déploiements (routes : `convex/host/api.ts` du module `id`, fonctions
// `keyGithub.ts` et `keyGithubActions.ts`) : dépôts importables, détection, import (projet, clé du dépôt, secret,
// workflow et PR), mise à jour du workflow, débranchement, dépôt de l'éditeur délié, durées de conservation. L'app
// GitHub doit déjà être installée pour l'organisation : l'installer passe par le navigateur, depuis la console. La clé
// posée dans le dépôt ne sort jamais : elle va seulement au secret du dépôt.

import { FULL_KEY } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { defined, intOf } from "../options.js"
import { GestureCommand, ProjectGestureCommand } from "./gesture.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */

const full = FULL_KEY.full
const admin = "Il faut une clé d'accès complet (`basalte login`), au nom d'un admin de l'organisation. Une clé de dépôt ne fait pas ce geste."
const FRAMEWORKS = "nextjs, astro, tanstack-start, vite, sveltekit, nuxt, react-router, hgdc-docs, static ou other"

/** L'installation et le dépôt, `--installation` et `--repo`. @param {Values} values */
function repoOf(values) {
  const installationId = intOf(values, "installation")
  const repo = stringOf(values.repo)
  if (installationId === undefined || !repo) throw usageError("Donne --installation <id> et --repo <propriétaire/dépôt> (`basalte projects git repos`).")
  return { installationId, repo }
}

const REPO_OPTIONS = /** @type {Record<string, import("../command.js").OptionSpec>} */ ({
  installation: { type: "string", description: "identifiant de l'installation GitHub (`basalte projects git repos`)" },
  repo: { type: "string", description: "dépôt, propriétaire/nom" },
})

const gitRepos = () =>
  new GestureCommand("host", {
    name: "projects git repos",
    summary: "Liste les dépôts des installations GitHub de l'organisation que tu peux importer, et le projet qui a déjà importé chacun (GET /api/v1/host/github/repos).",
    examples: ["basalte projects git repos", "basalte projects git repos --json"],
    method: "GET",
    path: () => "/github/repos",
    show: (ctx, page) =>
      ctx.output.list(
        page,
        page.data.map((/** @type {{ installationId: number, fullName: string, defaultBranch: string, projectSlug: string | null }} */ r) => [
          r.fullName,
          String(r.installationId),
          r.defaultBranch,
          r.projectSlug ? `importé : ${r.projectSlug}` : "importable",
        ]),
        "",
      ),
  })

const gitDetect = () =>
  new GestureCommand("host", {
    name: "projects git detect",
    summary: "Déduit les réglages d'un dépôt (framework, Node, dossier, commandes, branche par défaut) pour préparer l'import (POST /api/v1/host/github/detect).",
    options: REPO_OPTIONS,
    examples: ["basalte projects git detect --installation 123 --repo acme/site", "basalte projects git detect --installation 123 --repo acme/site --json"],
    method: "POST",
    path: () => "/github/detect",
    body: (_ctx, values) => repoOf(values),
    show: (ctx, d) =>
      ctx.output.fields(d, [
        ["Framework", d.framework],
        ["Node", d.nodeVersion],
        ["Dossier racine", d.rootDirectory],
        ["Installation", d.installCommand ?? null],
        ["Build", d.buildCommand ?? null],
        ["Dossier publié", d.outputDirectory ?? null],
        ["Branche par défaut", d.defaultBranch],
      ]),
  })

const gitImport = () =>
  new GestureCommand("host", {
    name: "projects git import",
    summary:
      "Importe un dépôt GitHub : crée le projet et sa clé de dépôt, pose le secret et le workflow, et ouvre une PR. Si GitHub refuse la suite, le projet reste et l'erreur est dite ; `projects git workflow` reprend (POST /api/v1/host/github/import).",
    options: {
      ...REPO_OPTIONS,
      name: { type: "string", description: "nom du projet (obligatoire)" },
      branch: { type: "string", description: "branche de production (obligatoire)" },
      framework: { type: "string", description: `${FRAMEWORKS} (obligatoire)` },
      "node-version": { type: "string", description: "22.x ou 24.x (défaut : 24.x)" },
      "root-directory": { type: "string", description: "dossier qui contient package.json, depuis la racine du dépôt" },
      "install-command": { type: "string", description: "commande d'installation" },
      "build-command": { type: "string", description: "commande de build" },
      "output-directory": { type: "string", description: "dossier publié" },
    },
    examples: ["basalte projects git import --installation 123 --repo acme/site --name Site --branch main --framework astro"],
    method: "POST",
    path: () => "/github/import",
    body: (_ctx, values) => {
      const name = stringOf(values.name)
      const branch = stringOf(values.branch)
      const framework = stringOf(values.framework)
      if (!name || !branch || !framework) throw usageError("Donne --name, --branch et --framework (`basalte projects git detect` les propose).")
      return {
        ...repoOf(values),
        name,
        productionBranch: branch,
        framework,
        nodeVersion: stringOf(values["node-version"]) ?? "24.x",
        ...defined({
          rootDirectory: stringOf(values["root-directory"]),
          installCommand: stringOf(values["install-command"]),
          buildCommand: stringOf(values["build-command"]),
          outputDirectory: stringOf(values["output-directory"]),
        }),
      }
    },
    remedy: full,
    show: (ctx, r) => {
      if (r.error) ctx.output.info(`Projet ${r.projectSlug} créé, mais ${r.error}`)
      ctx.output.result(r, r.pullRequest ?? r.projectSlug)
    },
  })

const gitWorkflow = () =>
  new ProjectGestureCommand({
    name: "projects git workflow",
    summary: "Repose le workflow à jour par une PR, avec une clé de dépôt neuve ; les anciennes tombent une fois la PR ouverte (POST /api/v1/host/projects/{projet}/git/workflow).",
    examples: ["basalte projects git workflow --project mon-site", "basalte projects git workflow --json"],
    method: "POST",
    path: () => "/git/workflow",
    remedy: full,
    show: (ctx, r) => ctx.output.result(r, r.pullRequest),
  })

const gitDisconnect = () =>
  new ProjectGestureCommand({
    name: "projects git disconnect",
    summary: "Débranche le dépôt GitHub du projet : ses clés de dépôt sont révoquées, les déploiements passés restent (POST /api/v1/host/projects/{projet}/git/disconnect).",
    examples: ["basalte projects git disconnect --project mon-site", "basalte projects git disconnect --project mon-site --yes --json"],
    method: "POST",
    path: () => "/git/disconnect",
    question: () => "Débrancher le dépôt ? Ses clés de dépôt sont révoquées : le workflow ne déploiera plus.",
    remedy: full,
    show: (ctx, r) => ctx.output.done(r, "Dépôt débranché."),
  })

const gitDetach = () =>
  new ProjectGestureCommand({
    name: "projects git detach",
    summary: "Délie le dépôt relié pour l'éditeur de la documentation seulement ; admins (POST /api/v1/host/projects/{projet}/git/detach).",
    examples: ["basalte projects git detach --project docs", "basalte projects git detach --project docs --yes --json"],
    method: "POST",
    path: () => "/git/detach",
    question: () => "Délier le dépôt de l'éditeur ?",
    remedy: admin,
    show: (ctx, r) => ctx.output.done(r, "Dépôt de l'éditeur délié."),
  })

const KINDS = /** @type {const} */ ([
  ["canceled", "annulés"],
  ["errored", "en échec"],
  ["preview", "previews"],
  ["production", "anciennes productions"],
])

/** Une durée en jours, ou `never`. @param {Values} values @param {string} name */
function daysOf(values, name) {
  const raw = stringOf(values[name])
  if (raw === undefined) return undefined
  if (raw === "never") return null
  const days = intOf(values, name)
  if (days === undefined || days < 1 || days > 3650) throw usageError(`--${name} attend un nombre de jours entre 1 et 3650, ou never.`)
  return days
}

/** Les durées, une ligne par sorte de déploiement. @param {Context} ctx @param {Record<string, number | null>} r */
const showRetention = (ctx, r) =>
  ctx.output.fields(
    r,
    KINDS.map(([key, label]) => [label, r[key] === null ? "jamais effacés" : `${r[key]} jours`]),
  )

const retentionGet = () =>
  new ProjectGestureCommand({
    name: "projects retention get",
    summary: "Montre combien de jours les déploiements du projet sont gardés, par sorte (GET /api/v1/host/projects/{projet}/retention).",
    examples: ["basalte projects retention get --project mon-site", "basalte projects retention get --json"],
    method: "GET",
    path: () => "/retention",
    show: showRetention,
  })

const retentionSet = () =>
  new ProjectGestureCommand({
    name: "projects retention set",
    summary: "Change combien de jours les déploiements du projet sont gardés ; une option absente garde sa durée ; admins (PATCH /api/v1/host/projects/{projet}/retention).",
    options: Object.fromEntries(KINDS.map(([key, label]) => [key, { type: "string", description: `${label} : jours (1 à 3650) ou never` }])),
    examples: ["basalte projects retention set --project mon-site --preview 30", "basalte projects retention set --production never --json"],
    method: "PATCH",
    path: () => "/retention",
    body: (_ctx, values) => defined(Object.fromEntries(KINDS.map(([key]) => [key, daysOf(values, key)]))),
    changes: true,
    remedy: admin,
    show: showRetention,
  })

/** Les commandes de la famille `projects`, après celles de `projects.js`. */
export const projectsGit = () => [gitRepos(), gitDetect(), gitImport(), gitWorkflow(), gitDisconnect(), gitDetach(), retentionGet(), retentionSet()]
