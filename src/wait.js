// L'attente de `--wait` : relire un état toutes les `--interval` secondes jusqu'à la fin, `--timeout` secondes au plus.
// Partagée par `deployments get`, `deployments redeploy`, `domains add` et `domains check`.

import { BasalteError, usageError } from "./errors.js"

/**
 * Les options `--wait`, `--interval` et `--timeout`, hors de `basalte mcp` (elles ne finissent pas).
 * @param {string} until ce qu'on attend, « qu'il soit prêt ou en échec »
 * @param {{ interval: number, timeout: number }} defaults en secondes
 * @returns {Record<string, import("./command.js").OptionSpec>}
 */
export const waitOptions = (until, defaults) => ({
  wait: { type: "boolean", description: `attend ${until} ; code 1 en échec ou au délai dépassé`, mcp: false },
  interval: { type: "string", description: `avec --wait : secondes entre deux lectures (défaut : ${defaults.interval})`, mcp: false },
  timeout: { type: "string", description: `avec --wait : attente la plus longue, en secondes (défaut : ${defaults.timeout})`, mcp: false },
})

/**
 * Un nombre de secondes positif, ou une erreur d'usage.
 * @param {import("./command.js").Values[string]} value
 * @param {number} fallback
 * @param {string} name
 */
export function seconds(value, fallback, name) {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) throw usageError(`--${name} attend un nombre de secondes positif (reçu : ${value}).`)
  return number
}

/**
 * Le rythme et l'échéance d'une attente, lus avant tout appel : une valeur fausse est une erreur d'usage.
 * @param {import("./command.js").Values} values
 * @param {{ interval: number, timeout: number }} defaults
 */
export function waitPlan(values, defaults) {
  const interval = seconds(values.interval, defaults.interval, "interval") * 1000
  const timeout = seconds(values.timeout, defaults.timeout, "timeout")
  return { interval, timeout, deadline: () => Date.now() + timeout * 1000 }
}

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Relit `read` jusqu'à `done`. Chaque nouvel état s'écrit sur stderr (rien en `--json`). Au-delà de l'échéance :
 * `wait_timeout`, code 1.
 * @template T
 * @param {{ first: T, read: () => Promise<T>, done: (state: T) => boolean, label: (state: T) => string,
 *   late: (state: T) => string, interval: number, timeout: number, deadline: number,
 *   output: import("./output.js").Output, remedy: string }} spec `late` : ce qui n'est pas fini, « dpl_1 toujours building »
 * @returns {Promise<T>}
 */
export async function pollUntil(spec) {
  let state = spec.first
  for (let seen = ""; !spec.done(state); state = await spec.read()) {
    const label = spec.label(state)
    if (label !== seen && !spec.output.json) spec.output.info(label)
    seen = label
    if (Date.now() + spec.interval > spec.deadline)
      throw new BasalteError("wait_timeout", `${spec.late(state)} après ${spec.timeout} s d'attente.`, { remedy: spec.remedy })
    await sleep(spec.interval)
  }
  return state
}
