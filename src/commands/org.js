// Famille `org` : l'organisation en lecture seule, `/api/v1/org…` (routes : `convex/org/api.ts` du module `id`,
// fonctions : `convex/org/keyReads.ts`, ADR 0020). Une clé n'y lit que si un admin a coché « Lire l'organisation » à
// sa création ; la CLI essaie les clés du poste l'une après l'autre (`OrgCommand`). Les écritures (membres, rôles,
// invitations, nom, projets) sont à l'équipe HGDC : `org-writes.js`.

import { OrgCommand, paging } from "../api-command.js"
import { stringOf } from "../command.js"
import { grouped, zurich } from "../format.js"

/**
 * @typedef {{ id: string, name: string, slug: string, ide: string | null, verified: boolean, member_count: number,
 *   project_count: number }} Organization
 * @typedef {{ name: string, email: string, role: string }} Member
 * @typedef {{ id: string, slug: string, name: string, kind: string, modules: string[] }} Project
 * @typedef {{ id: string, kind: string, at: string, actor_name: string, target: string | null, role: string | null,
 *   user_agent: string | null, test_account: boolean }} Activity
 */

export class OrgShowCommand extends OrgCommand {
  constructor() {
    super("org", {
      name: "org show",
      effect: "read",
      summary: "Montre l'organisation de la clé : nom, slug, IDE, membres et projets (GET /api/v1/org).",
      examples: ["basalte org show", "basalte org show --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const o = /** @type {Organization} */ (await this.http(ctx, values)(""))
    ctx.output.fields(o, [
      ["Identifiant", o.id],
      ["Nom", o.name],
      ["Slug", o.slug],
      ["IDE", o.ide],
      ["Vérifiée", o.verified ? "oui" : "non"],
      ["Membres", grouped(o.member_count)],
      ["Projets", grouped(o.project_count)],
    ])
    return 0
  }
}

export class OrgMembersCommand extends OrgCommand {
  constructor() {
    super("org", {
      name: "org members",
      effect: "read",
      summary: "Liste les membres de l'organisation : nom, adresse e-mail, rôle (GET /api/v1/org/members).",
      examples: ["basalte org members", "basalte org members --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    // Des données personnelles : seulement dans la sortie, jamais dans --debug (le chemin seul y passe).
    const page = /** @type {{ data: Member[] }} */ (await this.http(ctx, values)("/members"))
    ctx.output.list(page, page.data.map((m) => [m.name, m.email, m.role]), "")
    return 0
  }
}

export class OrgProjectsCommand extends OrgCommand {
  constructor() {
    super("org", {
      name: "org projects",
      effect: "read",
      summary: "Liste les projets de l'organisation et les modules de chacun (GET /api/v1/org/projects).",
      examples: ["basalte org projects", "basalte org projects --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const page = /** @type {{ data: Project[] }} */ (await this.http(ctx, values)("/projects"))
    ctx.output.list(page, page.data.map((p) => [p.slug, p.id, p.name, p.kind, p.modules.join(", ")]), "")
    return 0
  }
}

export class OrgActivityCommand extends OrgCommand {
  constructor() {
    super("org", {
      name: "org activity",
      effect: "read",
      summary: "Liste le journal de l'organisation, le plus récent d'abord : date, auteur, geste, cible (GET /api/v1/org/activity).",
      options: paging("cursor"),
      examples: ["basalte org activity", "basalte org activity --limit 50 --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const query = { limit: stringOf(values.limit), cursor: stringOf(values.cursor) }
    const page = /** @type {{ data: Activity[], has_more: boolean, next_cursor: string | null }} */ (await this.http(ctx, values)("/activity", { query }))
    ctx.output.list(page, page.data.map((a) => [zurich(a.at) ?? "", a.actor_name, a.kind, a.target ?? "", a.role ?? ""]), "--cursor")
    return 0
  }
}
