// Le registre : la seule liste des commandes. L'aide, `--help --json` (et plus tard la doc et le MCP) en sortent,
// et le choix d'une commande par son nom se fait ici seulement.

import { readFileSync } from "node:fs"

import { DeployCommand } from "./commands/deploy.js"
import { DeploymentsListCommand, ProjectsListCommand, PromoteCommand, RollbackCommand } from "./commands/deployments.js"
import { EnvListCommand, EnvRemoveCommand, EnvSetCommand } from "./commands/env.js"
import { LogsCommand } from "./commands/logs.js"
import { LoginCommand, LogoutCommand } from "./commands/login.js"
import { MailGetCommand, MailListCommand, MailSendCommand } from "./commands/mail.js"
import { IncidentsListCommand, MonitorActionCommand, MonitorsListCommand } from "./commands/status.js"
import { WhoamiCommand } from "./commands/whoami.js"
import { COMMON } from "./command.js"
import { EXIT_HELP, usageError } from "./errors.js"

export const COMMANDS = [
  new DeployCommand(),
  new WhoamiCommand(),
  new LoginCommand(),
  new LogoutCommand(),
  new ProjectsListCommand(),
  new DeploymentsListCommand(),
  new PromoteCommand(),
  new RollbackCommand(),
  new LogsCommand(),
  new EnvListCommand(),
  new EnvSetCommand(),
  new EnvRemoveCommand(),
  new MailSendCommand(),
  new MailListCommand(),
  new MailGetCommand(),
  new MonitorsListCommand(),
  new MonitorActionCommand("pause", "Met un moniteur en pause : plus de contrôle ni d'alerte"),
  new MonitorActionCommand("resume", "Reprend la surveillance d'un moniteur en pause"),
  new IncidentsListCommand(),
]

export const VERSION = /** @type {{ version: string }} */ (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
).version

const MAX_WORDS = Math.max(...COMMANDS.map((command) => command.name.split(" ").length))

/**
 * La commande au nom le plus long qui ouvre la ligne (`status monitors pause` avant `status`), et le reste.
 * @param {string[]} argv
 */
export function findCommand(argv) {
  for (let size = MAX_WORDS; size >= 1; size--) {
    const command = COMMANDS.find((candidate) => candidate.name === argv.slice(0, size).join(" "))
    if (command) return { command, rest: argv.slice(size) }
  }
  const words = argv.slice(0, MAX_WORDS).filter((word) => !word.startsWith("-"))
  const family = COMMANDS.filter((command) => command.name.startsWith(`${argv[0]} `)).map((command) => command.name)
  throw usageError(`Commande inconnue : ${words.join(" ")}.`, family.length ? `Commandes proches : ${family.join(", ")}.` : undefined)
}

const KEY_HELP = [
  "Clé : BASALTE_TOKEN, BASALTE_TOKEN_FILE, ou le fichier écrit par `basalte login --token-stdin`. Jamais en option.",
  "Les commandes mail et status lisent d'abord BASALTE_MAIL_TOKEN et BASALTE_STATUS_TOKEN.",
].join("\n")
const WIDTH = Math.max(...COMMANDS.map((command) => command.name.length)) + 2

export function helpText() {
  return [
    `basalte ${VERSION} : la CLI de Basalte.`,
    "",
    "Utilisation : basalte <commande> [options]",
    "",
    "Commandes :",
    ...COMMANDS.map((command) => `  ${command.name.padEnd(WIDTH)} ${command.summary}`),
    "",
    "Options de toutes les commandes :",
    ...Object.entries(COMMON).map(([name, spec]) => `  --${name.padEnd(8)} ${spec.description}`),
    "  --version  affiche la version",
    "",
    KEY_HELP,
    "",
    "Codes de sortie :",
    ...EXIT_HELP.map(([code, meaning]) => `  ${code}  ${meaning}`),
    "",
    "Aide d'une commande : basalte <commande> --help",
  ].join("\n")
}

/** Tout ce que la CLI accepte, lisible par une machine. */
export function describeAll() {
  return {
    name: "basalte",
    version: VERSION,
    commands: COMMANDS.map((command) => command.describe()),
    exitCodes: EXIT_HELP.map(([code, meaning]) => ({ code, meaning })),
    env: ["BASALTE_TOKEN", "BASALTE_TOKEN_FILE", "BASALTE_MAIL_TOKEN", "BASALTE_STATUS_TOKEN", "BASALTE_PROJECT", "BASALTE_API", "BASALTE_BRANCH", "XDG_CONFIG_HOME", "NO_COLOR"],
  }
}
