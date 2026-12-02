// Famille `env` : les variables d'un projet de Déploiements, `/api/v1/host/projects/:project/env…`. `list` montre les
// noms ; `set` lit la valeur sur l'entrée standard ou dans un fichier, jamais en option. Une valeur ne sort que par
// `get`, réservé à l'équipe HGDC (route `staff`), jamais pour une variable sensible : sur stdout seulement.

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { ApiError } from "../api.js"
import { ProjectCommand } from "../api-command.js"
import { stringOf } from "../command.js"
import { BasalteError, EXIT, usageError } from "../errors.js"
import { confirm, readStdin, YES } from "../stdin.js"
import { zurich } from "../format.js"
import { STAFF_ONLY } from "./billing-writes.js"

/** @typedef {{ id: string, key: string, targets: string[], type: string, comment: string | null }} EnvVar */

/** 64 Ko au plus côté API ; un fichier plus gros n'est pas une valeur. */
const MAX_VALUE_BYTES = 64 * 1024
const TARGET = /** @type {import("../command.js").OptionSpec} */ ({
  type: "string",
  multiple: true,
  description: "production, preview ou development ; répète l'option pour plusieurs",
})
const NAME = { name: "nom", description: "nom de la variable (lettres, chiffres et _)" }

/** La valeur, sans le saut de ligne final qu'ajoutent `echo` et les éditeurs. @param {string} text */
const valueOf = (text) => text.replace(/\r?\n$/, "")

export class EnvListCommand extends ProjectCommand {
  constructor() {
    super({
      name: "env list",
      effect: "read",
      summary: "Liste les variables du projet : nom, environnements, type. Jamais une valeur.",
      examples: ["basalte env list --project mon-site", "basalte env list --project mon-site --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: EnvVar[] }} */ (await this.client(ctx, values).envVars())
    ctx.output.list(page, page.data.map((v) => [v.key, v.targets.join(","), v.type, v.id]), "")
    return 0
  }
}

/** @typedef {{ id: string, at: number, action: string, key: string, detail: string | null, actor: string }} AuditEntry */

export class EnvAuditCommand extends ProjectCommand {
  constructor() {
    super({
      name: "env audit",
      effect: "read",
      summary: "Montre qui a changé quelle variable, et quand (création, changement, retrait, lecture) ; jamais une valeur (GET …/env/audit).",
      examples: ["basalte env audit --project mon-site", "basalte env audit --project mon-site --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: AuditEntry[] }} */ (await this.client(ctx, values).envAudit())
    ctx.output.list(page, page.data.map((e) => [zurich(e.at) ?? "", e.action, e.key, e.actor, e.detail ?? ""]), "")
    return 0
  }
}

export class EnvSetCommand extends ProjectCommand {
  constructor() {
    super({
      name: "env set",
      effect: "destructive",
      summary: "Pose une variable ; la valeur arrive sur l'entrée standard ou par --from-file. Remplace celle du même nom.",
      args: [NAME],
      options: {
        target: TARGET,
        "from-file": { type: "string", description: "fichier qui contient la valeur (sinon l'entrée standard)" },
        sensitive: { type: "boolean", description: "variable sensible : jamais relue, ni en développement" },
        comment: { type: "string", description: "note visible dans la console" },
      },
      examples: [
        "doppler secrets get API_KEY --plain | basalte env set API_KEY --project mon-site --target production --sensitive",
        "basalte env set SITE_URL --project mon-site --target production --target preview --from-file url.txt",
      ],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const key = this.need(values, "nom")
    const targets = this.needAll(values, "target")
    const client = this.client(ctx, values)
    const file = stringOf(values["from-file"])
    if (file === undefined && ctx.stdin.isTTY && !ctx.output.json)
      ctx.output.info("Colle la valeur, puis Entrée et Ctrl-D (Ctrl-Z sous Windows).")
    const value = valueOf(file === undefined ? await readStdin(ctx.stdin, MAX_VALUE_BYTES, "Valeur trop longue (64 Ko au plus).") : readValue(resolve(ctx.cwd, file)))
    if (!value) throw usageError("Valeur vide : passe-la sur l'entrée standard ou par --from-file.")
    const comment = stringOf(values.comment)
    const body = { key, value, targets, ...(values.sensitive ? { type: "sensitive" } : {}), ...(comment ? { comment } : {}) }
    const saved = /** @type {EnvVar} */ (await client.setEnv(body))
    ctx.output.done(saved, `${saved.key} posée (${saved.targets.join(", ")}, ${saved.type}).`)
    return 0
  }
}

/** @param {string} path */
function readValue(path) {
  try {
    const text = readFileSync(path, "utf8")
    if (Buffer.byteLength(text) > MAX_VALUE_BYTES) throw usageError("Valeur trop longue (64 Ko au plus).")
    return text
  } catch (error) {
    if (error instanceof BasalteError) throw error
    throw usageError(`Fichier illisible : ${path}.`)
  }
}

export class EnvRemoveCommand extends ProjectCommand {
  constructor() {
    super({
      name: "env remove",
      effect: "destructive",
      summary: "Retire une variable, sur tous ses environnements ou sur ceux de --target.",
      args: [NAME],
      options: { target: { ...TARGET, description: "seulement les lignes qui couvrent cet environnement (une ligne part en entier) ; répétable" }, yes: YES },
      examples: ["basalte env remove API_KEY --project mon-site", "basalte env remove API_KEY --project mon-site --target preview --yes"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const key = this.need(values, "nom")
    const only = /** @type {string[] | undefined} */ (values.target)
    const client = this.client(ctx, values)
    const { data } = /** @type {{ data: EnvVar[] }} */ (await client.envVars())
    const rows = data.filter((v) => v.key === key && (!only || v.targets.some((t) => only.includes(t))))
    if (!rows.length) throw new BasalteError("not_found", `Aucune variable ${key} dans ce projet.`, { exit: EXIT.notFound, remedy: "Lance `basalte env list`." })
    await confirm(ctx, values, `Retirer ${key} (${rows.map((v) => v.targets.join(",")).join(" ; ")}) ?`, this.name)
    for (const row of rows) await client.removeEnv(row.id)
    ctx.output.done({ key, removed: rows.map((v) => v.id) }, `${key} retirée.`)
    return 0
  }
}

export class EnvGetCommand extends ProjectCommand {
  constructor() {
    super({
      name: "env get",
      effect: "read",
      summary: "Affiche la valeur d'une variable ordinaire, sur stdout seulement ; une sensible ne se relit jamais. Chaque lecture entre au journal du coffre. Équipe HGDC seulement, par son jeton personnel (POST …/env/{id}/reveal).",
      args: [NAME],
      options: { target: { type: "string", description: "production, preview ou development : la ligne de cet environnement, si le nom en a plusieurs" } },
      examples: ["basalte env get SITE_URL --project mon-site --org kfisa", "basalte env get SITE_URL --project mon-site --target preview --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const key = this.need(values, "nom")
    const target = stringOf(values.target)
    const client = this.client(ctx, values)
    const { data } = /** @type {{ data: EnvVar[] }} */ (await client.envVars())
    const rows = data.filter((v) => v.key === key && (!target || v.targets.includes(target)))
    if (!rows.length) throw new BasalteError("not_found", `Aucune variable ${key}${target ? ` en ${target}` : ""} dans ce projet.`, { exit: EXIT.notFound, remedy: "Lance `basalte env list`." })
    if (rows.length > 1)
      throw usageError(`${key} a une ligne par environnement (${rows.map((v) => v.targets.join(",")).join(" ; ")}) : choisis-en une avec --target.`)
    const row = /** @type {EnvVar} */ (rows[0])
    if (row.type === "sensitive") throw usageError(`${key} est sensible : sa valeur ne se relit jamais, ni dans la console ni ici.`)
    try {
      const { value } = /** @type {{ key: string, value: string }} */ (await client.revealEnv(row.id))
      ctx.output.result({ key, targets: row.targets, value }, value)
    } catch (error) {
      if (error instanceof ApiError && error.status === 403 && error.message.includes("équipe HGDC")) error.remedy = STAFF_ONLY
      throw error
    }
    return 0
  }
}
