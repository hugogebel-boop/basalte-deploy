// `hgdc link` et `hgdc unlink` : lient le dossier de travail à un projet de Déploiements, pour se passer de
// --project (`link.js`). Hors de `hgdc mcp` : ils écrivent sur le poste.

import { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { DEFAULT_API } from "../api.js"
import { ApiCommand } from "../api-command.js"
import { Command, stringOf } from "../command.js"
import { BasalteError, EXIT, usageError } from "../errors.js"
import { findLinkFile, LEGACY_LINK_FILE, LINK_DIR, LINK_FILE, normalApi } from "../link.js"
import { ask, canAsk } from "../stdin.js"

/** @typedef {{ id: string, slug: string, name: string }} Project */

export class LinkCommand extends ApiCommand {
  constructor() {
    super("host", {
      name: "link",
      effect: "write",
      summary: "Lie le dossier à un projet de Déploiements (.hgdc/project.json) : plus besoin de --project ici.",
      options: { project: { type: "string", description: "identifiant ou slug du projet (sans : liste et question, dans un terminal)" } },
      examples: ["hgdc link", "hgdc link --project mon-site"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const wanted = stringOf(values.project)
    if (!wanted && !canAsk(ctx))
      throw usageError("Indique le projet : hgdc link --project <projet>. Hors terminal, la CLI ne pose pas de question.", "Lance `hgdc projects list`.")
    const page = /** @type {{ data: Project[] }} */ (await this.http(ctx, values)("/projects"))
    if (!page.data.length)
      throw new BasalteError("not_found", "La clé ne voit aucun projet de Déploiements.", { remedy: "Crée le projet dans la console, ou vérifie la clé : `hgdc whoami`.", exit: EXIT.notFound })
    const project = wanted ? page.data.find((p) => p.id === wanted || p.slug === wanted) : await choose(ctx, page.data)
    if (!project)
      throw new BasalteError("not_found", `Projet introuvable pour cette clé : ${wanted}.`, { remedy: "Lance `hgdc projects list`.", exit: EXIT.notFound })

    // L'identifiant reste vrai si le slug change ; l'adresse seulement si ce n'est pas celle par défaut.
    const api = normalApi(this.apiOf(ctx, values))
    const file = join(ctx.cwd, LINK_FILE)
    mkdirSync(dirname(file), { recursive: true })
    // Avec un jeton personnel, l'organisation du projet suit le dossier : les commandes lancées ici la prennent.
    const { organization } = this.access(ctx, values)
    const record = { project: project.id, ...(api === DEFAULT_API ? {} : { api }), ...(organization ? { organization } : {}) }
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`)
    // Sinon l'ancien lien reviendrait au premier `hgdc unlink`.
    rmSync(join(ctx.cwd, LEGACY_LINK_FILE), { force: true })
    const gitignore = ignoreLinkDir(ctx.cwd)
    const note = { added: `${LINK_DIR}/ ajouté à .gitignore.`, present: `.gitignore ignore déjà ${LINK_DIR}/.`, absent: `Pas de .gitignore ici : ajoute ${LINK_DIR}/ à celui du dépôt.` }
    ctx.output.done(
      { project: project.id, slug: project.slug, file, gitignore },
      `Dossier lié au projet ${project.slug} (${project.id}) : ${LINK_FILE}.\n${note[gitignore]}`,
    )
    return EXIT.ok
  }
}

/**
 * Liste les projets sur stderr et demande lequel, par numéro ou par slug.
 * @param {import("../command.js").Context} ctx
 * @param {Project[]} projects
 */
async function choose(ctx, projects) {
  projects.forEach((p, index) => ctx.output.info(`  ${String(index + 1).padStart(2)}  ${p.slug}  ${p.name}`))
  const answer = await ask(ctx, "Projet à lier (numéro ou slug) : ")
  const project = projects[Number(answer) - 1] ?? projects.find((p) => p.slug === answer || p.id === answer)
  if (!project) throw usageError(`Choix inconnu : ${answer || "(vide)"}. Rien n'a changé.`, "Relance `hgdc link`.")
  return project
}

/**
 * Ajoute `.hgdc/` au `.gitignore` du dossier s'il existe et ne l'ignore pas encore. Jamais de `.gitignore` créé.
 * @param {string} dir
 * @returns {"added" | "present" | "absent"}
 */
function ignoreLinkDir(dir) {
  const file = join(dir, ".gitignore")
  if (!existsSync(file)) return "absent"
  const text = readFileSync(file, "utf8")
  if (text.split(/\r?\n/).some((line) => /^\/?\.hgdc(\/(\*\*?)?)?$/.test(line.trim()))) return "present"
  writeFileSync(file, `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${LINK_DIR}/\n`)
  return "added"
}

export class UnlinkCommand extends Command {
  constructor() {
    super({
      name: "unlink",
      effect: "write",
      summary: "Retire le lien du dossier à un projet (le .hgdc/project.json le plus proche).",
      examples: ["hgdc unlink"],
    })
  }

  /** @param {import("../command.js").Context} ctx */
  async run(ctx) {
    // Même illisible, le fichier se retire : on ne le lit pas.
    const file = findLinkFile(ctx.cwd)
    if (!file) {
      ctx.output.done({ unlinked: false }, "Aucun projet lié ici : rien à retirer.")
      return EXIT.ok
    }
    rmSync(file)
    try {
      rmdirSync(dirname(file))
    } catch (error) {
      // Le dossier garde d'autres fichiers : il reste.
      if (!(error instanceof Error && "code" in error && error.code === "ENOTEMPTY")) throw error
    }
    ctx.output.done({ unlinked: true, file }, `Lien retiré : ${file}.`)
    return EXIT.ok
  }
}
