// Lit la ligne de commande, choisit la commande dans le registre, la lance et rend le code de sortie.

import { parseStrict } from "./command.js"
import { EXIT, usageError } from "./errors.js"
import { withCurrentNames } from "./names.js"
import { Output } from "./output.js"
import { describeAll, familyCommands, familyHelpText, findCommand, helpText, VERSION } from "./registry.js"

/**
 * @param {string[]} argv arguments après le nom du programme
 * @returns {Promise<number>}
 */
export async function main(argv) {
  const env = withCurrentNames(process.env)
  // Le mode se connaît avant l'analyse : une erreur d'usage s'écrit déjà en JSON.
  const output = new Output({
    json: argv.includes("--json"),
    debug: argv.includes("--debug"),
    stdout: process.stdout,
    stderr: process.stderr,
    env,
  })
  try {
    const [name] = argv
    if (name === undefined || name.startsWith("-")) return global(argv, output)
    const family = argv.includes("--help") || argv.includes("-h") ? familyCommands(argv) : undefined
    if (family) {
      output.stdout.write(output.json ? `${JSON.stringify({ commands: family.map((command) => command.describe()) })}\n` : `${familyHelpText(family)}\n`)
      return 0
    }
    const { command, rest } = findCommand(argv)
    const values = command.parse(rest)
    if (values.help) {
      output.stdout.write(output.json ? `${JSON.stringify(command.describe())}\n` : `${command.helpText()}\n`)
      return 0
    }
    return await command.run({ env, cwd: process.cwd(), stdin: process.stdin, output }, values)
  } catch (error) {
    return output.error(error)
  }
}

/**
 * `hgdc`, `hgdc --help [--json]`, `hgdc --version`.
 * @param {string[]} argv
 * @param {Output} output
 */
function global(argv, output) {
  const { values } = parseStrict(argv, {
    help: { type: "boolean", short: "h" },
    json: { type: "boolean" },
    debug: { type: "boolean" },
    version: { type: "boolean" },
  })
  if (values.version) {
    output.stdout.write(output.json ? `${JSON.stringify({ version: VERSION })}\n` : `${VERSION}\n`)
    return EXIT.ok
  }
  if (values.help) {
    output.stdout.write(output.json ? `${JSON.stringify(describeAll())}\n` : `${helpText()}\n`)
    return EXIT.ok
  }
  if (output.json) throw usageError("Indique une commande.")
  // Sans commande, l'aide s'affiche, mais l'appel était incomplet.
  output.stderr.write(`${helpText()}\n`)
  return EXIT.usage
}
