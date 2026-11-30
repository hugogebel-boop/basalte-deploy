// `basalte mcp` : le serveur MCP en stdio. Les outils sont les commandes que le registre lui donne.

import { Command } from "../command.js"
import { serve } from "../mcp.js"

export class McpCommand extends Command {
  /**
   * @param {Command[]} tools les commandes exposées, choisies dans le registre
   * @param {string} version
   */
  constructor(tools, version) {
    super({
      name: "mcp",
      summary: "Serveur MCP en stdio pour un agent (Claude Code, Cursor) : les lectures, `mail send` et `whoami` en outils.",
      examples: ["claude mcp add basalte -- npx -y basalte mcp", "BASALTE_TOKEN=… basalte mcp"],
    })
    this.tools = tools
    this.version = version
  }

  /** @param {import("../command.js").Context} ctx */
  async run(ctx) {
    const host = { env: ctx.env, cwd: ctx.cwd, stderr: ctx.output.stderr }
    await serve(ctx.stdin, ctx.output.stdout, { tools: this.tools, version: this.version, host })
    return 0
  }
}
