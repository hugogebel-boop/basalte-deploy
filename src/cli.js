#!/usr/bin/env node
// basalte-deploy : construit le projet et le déploie sur Déploiements (Basalte).
// La clé se lit dans BASALTE_TOKEN, jamais en argument : un argument se lit dans la liste des processus.

import { appendFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseArgs } from "node:util"

import { ApiError, createClient, DEFAULT_API } from "./api.js"
import { deploy } from "./deploy.js"
import { metaOf } from "./meta.js"
import { outputLines, tokenOf } from "./token.js"

const HELP = `Utilisation : basalte-deploy --project <projet> [--prod] [--branch <branche>] [--cwd <dossier>] [--api <adresse>]

  --project   identifiant, slug ou nom du projet (ou BASALTE_PROJECT)
  --prod      déploie en production (sinon en preview)
  --branch    branche montrée dans la console (ou BASALTE_BRANCH ; par défaut : celle de GitHub Actions ou de Git)
  --cwd       dossier du projet, celui qui contient package.json (par défaut : le dossier courant)
  --api       adresse de l'API (par défaut : ${DEFAULT_API}, ou BASALTE_API)

La clé du projet se lit dans la variable BASALTE_TOKEN.`

async function main() {
  const { values } = parseArgs({
    options: {
      project: { type: "string" },
      prod: { type: "boolean", default: false },
      branch: { type: "string" },
      cwd: { type: "string" },
      api: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  })
  if (values.help) {
    console.log(HELP)
    return 0
  }
  const token = tokenOf(process.env)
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
    meta: metaOf(values.branch ? { ...process.env, BASALTE_BRANCH: values.branch } : process.env, root),
    print: (line) => console.log(line),
    ...(inActions ? { mask: (/** @type {string} */ value) => console.log(`::add-mask::${value}`) } : {}),
  })
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      outputLines({ url: result.url, deployment: result.id, status: result.status }),
    )
  return result.ok ? 0 : 1
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof ApiError || error instanceof Error ? error.message : String(error))
    process.exit(1)
  },
)
