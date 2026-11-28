#!/usr/bin/env node
// basalte-deploy : construit le projet et le déploie sur Déploiements (Basalte).
// La clé se lit dans BASALTE_TOKEN, jamais en argument : un argument se lit dans la liste des processus.

import { execFileSync } from "node:child_process"
import { appendFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseArgs } from "node:util"

import { ApiError, createClient, DEFAULT_API } from "./api.js"
import { deploy } from "./deploy.js"

const HELP = `Utilisation : basalte-deploy --project <projet> [--prod] [--cwd <dossier>] [--api <adresse>]

  --project   identifiant, slug ou nom du projet (ou BASALTE_PROJECT)
  --prod      déploie en production (sinon en preview)
  --cwd       dossier du projet, celui qui contient package.json (par défaut : le dossier courant)
  --api       adresse de l'API (par défaut : ${DEFAULT_API}, ou BASALTE_API)

La clé du projet se lit dans la variable BASALTE_TOKEN.`

/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined
  } catch {
    return undefined
  }
}

/** Branche, commit et run d'après GitHub Actions, sinon d'après Git. */
function metaOf(/** @type {NodeJS.ProcessEnv} */ env, /** @type {string} */ root) {
  const runUrl =
    env.GITHUB_SERVER_URL === "https://github.com" && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID
      ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
      : undefined
  const branch = env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || git(root, ["rev-parse", "--abbrev-ref", "HEAD"])
  const commitSha = git(root, ["rev-parse", "HEAD"]) ?? env.GITHUB_SHA
  const commitMessage = git(root, ["log", "-1", "--pretty=%B"])?.slice(0, 2000)
  return {
    ...(branch && branch !== "HEAD" ? { branch: branch.slice(0, 255) } : {}),
    ...(commitSha ? { commitSha } : {}),
    ...(commitMessage ? { commitMessage } : {}),
    ...(runUrl ? { runUrl } : {}),
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      project: { type: "string" },
      prod: { type: "boolean", default: false },
      cwd: { type: "string" },
      api: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  })
  if (values.help) {
    console.log(HELP)
    return 0
  }
  const token = process.env.BASALTE_TOKEN
  const project = values.project ?? process.env.BASALTE_PROJECT
  if (!token) throw new Error("Pose la clé du projet dans la variable BASALTE_TOKEN.")
  if (!project) throw new Error(`Indique le projet par --project.\n\n${HELP}`)
  const inActions = process.env.GITHUB_ACTIONS === "true"
  if (inActions) console.log(`::add-mask::${token}`)

  const root = resolve(values.cwd ?? ".")
  const result = await deploy({
    client: createClient({ api: values.api ?? process.env.BASALTE_API ?? DEFAULT_API, token, project }),
    root,
    production: values.prod,
    meta: metaOf(process.env, root),
    print: (line) => console.log(line),
    ...(inActions ? { mask: (/** @type {string} */ value) => console.log(`::add-mask::${value}`) } : {}),
  })
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `url=${result.url}\ndeployment=${result.id}\nstatus=${result.status}\n`)
  return result.ok ? 0 : 1
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof ApiError || error instanceof Error ? error.message : String(error))
    process.exit(1)
  },
)
