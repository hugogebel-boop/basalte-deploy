// Un geste de la console par l'API par clé, décrit plutôt qu'écrit : une adresse, un corps tiré des options, une
// confirmation s'il ne se rattrape pas, puis une phrase (ou la réponse en `--json`). `GestureCommand` passe par la clé
// du module ou le jeton personnel ; `ProjectGestureCommand`, de même sous un projet de Déploiements ;
// `StaffGestureCommand`, par le jeton personnel d'un compte de l'équipe HGDC seulement.
// Une écriture qui n'est ni un `PUT` ni un `PATCH` ne se rejoue qu'après un 429 : rejouée après une panne, elle se
// ferait deux fois.

import { createHttp } from "../api.js"
import { ApiCommand, ProjectCommand, withKeyRemedy } from "../api-command.js"
import { stringOf } from "../command.js"
import { EXIT, usageError } from "../errors.js"
import { resolveProject } from "../link.js"
import { confirm, YES } from "../stdin.js"
import { StaffWriteCommand } from "./billing-writes.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */

/**
 * @typedef {{
 *   name: string,
 *   summary: string,
 *   effect?: "read" | "write" | "destructive",
 *   args?: import("../command.js").ArgSpec[],
 *   options?: Record<string, import("../command.js").OptionSpec>,
 *   examples: string[],
 *   method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
 *   path: (values: Values) => string,
 *   body?: (ctx: Context, values: Values) => Record<string, unknown>,
 *   changes?: true,
 *   question?: (values: Values) => string,
 *   remedy?: string,
 *   show: (ctx: Context, answer: any, values: Values) => void,
 * }} GestureSpec
 * `changes` : un corps vide est une erreur d'usage (« Rien à changer »). `question` : le geste se confirme (ou `--yes`).
 * `show` : ce que la commande écrit, à partir de la réponse.
 */

/** Le corps d'une fiche : `options` du geste, plus `--yes` s'il se confirme. @param {GestureSpec} spec */
const specOf = (spec) => ({
  name: spec.name,
  effect: spec.effect ?? (spec.method === "GET" ? "read" : spec.question ? "destructive" : "write"),
  summary: spec.summary,
  ...(spec.args ? { args: spec.args } : {}),
  options: { ...spec.options, ...(spec.question ? { yes: YES } : {}) },
  examples: spec.examples,
})

/**
 * @param {import("../command.js").Command & { spec: GestureSpec }} command
 * @param {Context} ctx
 * @param {Values} values
 * @param {(path: string, request?: import("../api.js").RequestOptions) => Promise<unknown>} http
 */
async function runGesture(command, ctx, values, http) {
  const { spec } = command
  for (const arg of spec.args ?? []) command.need(values, arg.name)
  const body = spec.body?.(ctx, values)
  if (spec.changes && body && !Object.keys(body).length)
    throw usageError("Rien à changer : donne au moins une option.", `Lance \`basalte ${spec.name} --help\`.`)
  if (spec.question) await confirm(ctx, values, spec.question(values), spec.name)
  const idempotent = spec.method === "GET" || spec.method === "PUT" || spec.method === "PATCH"
  const call = http(spec.path(values), {
    method: spec.method,
    ...(body ? { json: body } : {}),
    ...(idempotent ? {} : { retry: "refused" }),
  })
  spec.show(ctx, await (spec.remedy ? withKeyRemedy(call, spec.remedy) : call), values)
  return EXIT.ok
}

export class GestureCommand extends ApiCommand {
  /** @param {"host" | "mail" | "status"} product @param {GestureSpec} spec */
  constructor(product, spec) {
    super(product, specOf(spec))
    this.spec = spec
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    return await runGesture(this, ctx, values, this.http(ctx, values))
  }
}

export class StaffGestureCommand extends StaffWriteCommand {
  /** @param {string} base @param {GestureSpec} spec */
  constructor(base, spec) {
    super(specOf(spec), base)
    this.spec = spec
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    return await runGesture(this, ctx, values, this.http(ctx, values))
  }
}

/** Un geste sur un projet de Déploiements : `--project`, sinon celui de `basalte link` ; adresses sous le projet. */
export class ProjectGestureCommand extends ProjectCommand {
  /** @param {GestureSpec} spec */
  constructor(spec) {
    super(specOf(spec))
    this.spec = spec
  }

  /** @param {Context} ctx @param {Values} values */
  async run(ctx, values) {
    const project = resolveProject(ctx, { flag: stringOf(values.project), dir: ctx.cwd, api: this.apiOf(ctx, values), name: this.name })
    const http = createHttp({ ...this.access(ctx, values), base: `/api/v1/host/projects/${encodeURIComponent(project)}` })
    return await runGesture(this, ctx, values, http)
  }
}

/** Un identifiant dans une adresse. @param {Values} values @param {string} [name] */
export const idOf = (values, name = "id") => encodeURIComponent(String(values[name]))

/** La phrase de l'API (`message`), sinon `fallback`. @param {Context} ctx @param {any} answer @param {string} fallback */
export const said = (ctx, answer, fallback) => ctx.output.done(answer, typeof answer?.message === "string" ? answer.message : fallback)
