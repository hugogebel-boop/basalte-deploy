// Le registre : la seule liste des commandes. L'aide, `--help --json` (et plus tard la doc et le MCP) en sortent,
// et le choix d'une commande par son nom se fait ici seulement.

import { readFileSync } from "node:fs"

import { DeployCommand } from "./commands/deploy.js"
import { LoginCommand, LogoutCommand } from "./commands/login.js"
import { WhoamiCommand } from "./commands/whoami.js"
import { COMMON } from "./command.js"
import { EXIT_HELP } from "./errors.js"

export const COMMANDS = [new DeployCommand(), new WhoamiCommand(), new LoginCommand(), new LogoutCommand()]

export const VERSION = /** @type {{ version: string }} */ (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
).version

/** @param {string} name */
export function findCommand(name) {
  return COMMANDS.find((command) => command.name === name)
}

const KEY_HELP = "Clé : BASALTE_TOKEN, BASALTE_TOKEN_FILE, ou le fichier écrit par `basalte login --token-stdin`. Jamais en option."

export function helpText() {
  return [
    `basalte ${VERSION} : la CLI de Basalte.`,
    "",
    "Utilisation : basalte <commande> [options]",
    "",
    "Commandes :",
    ...COMMANDS.map((command) => `  ${command.name.padEnd(10)} ${command.summary}`),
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
    env: ["BASALTE_TOKEN", "BASALTE_TOKEN_FILE", "BASALTE_PROJECT", "BASALTE_API", "BASALTE_BRANCH", "XDG_CONFIG_HOME", "NO_COLOR"],
  }
}
