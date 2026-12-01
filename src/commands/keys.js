// Famille `keys` : les clés d'API de Déploiements de l'organisation, `/api/v1/host/keys` (routes : `convex/host/api.ts`
// du module `id`). Lire et révoquer seulement, avec une clé d'accès complet : aucune route ne crée de clé (la console,
// ou `basalte login`). Ni la clé ni son empreinte ne sortent, seulement son aperçu (`hgdc_host_…abcd`).

import { ApiCommand, withKeyRemedy } from "../api-command.js"
import { EXIT, usageError } from "../errors.js"
import { zurichDay } from "../format.js"
import { confirm, YES } from "../stdin.js"
import { maskToken } from "../token.js"

/**
 * @typedef {{ id: string, createdAt: number, name: string, prefix: string, createdBy: string, lastUsedAt: number | null,
 *   scopes: string[], expiresAt: number | null, projectSlug: string | null, legacy: boolean,
 *   status: "active" | "expired" | "orphaned" }} Key
 */

const day = (/** @type {number | null} */ ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : "")

/**
 * La clé de l'appel est-elle celle-ci ? L'API ne rend que l'aperçu : préfixe et quatre derniers caractères pour une
 * clé du kit (`hgdc_host_…abcd`), cinq premiers et quatre derniers pour une ancienne. Sert aussi aux clés d'E-mails.
 * @param {string} prefix l'aperçu rendu par l'API
 * @param {string} token
 */
export const isInUse = (prefix, token) => prefix === maskToken(token) || prefix === `${token.slice(0, 5)}…${token.slice(-4)}`

export class KeysListCommand extends ApiCommand {
  constructor() {
    super("host", {
      name: "keys list",
      effect: "read",
      summary: "Liste les clés d'API de Déploiements de l'organisation : aperçu, état, nom, droits, projet, dernier usage ; « en usage » marque la clé de l'appel (GET /api/v1/host/keys).",
      examples: ["basalte keys list", "basalte keys list --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { token } = this.access(ctx, values)
    const page = /** @type {{ data: Key[] }} */ (await withKeyRemedy(this.http(ctx, values)("/keys")))
    const rows = page.data.map((k) => [k.id, k.prefix, k.status, k.name, k.scopes.join(","), k.projectSlug ?? "organisation", day(k.lastUsedAt), isInUse(k.prefix, token) ? "en usage" : ""])
    ctx.output.list(page, rows, "")
    return EXIT.ok
  }
}

/**
 * @typedef {{ id: string, name: string, preview: string, access: string, createdAt: number, createdBy: string,
 *   orgReads: string[], expiresAt: number | null, lastUsedAt: number | null,
 *   status: "active" | "expired" | "revoked" | "orphaned" }} ModuleKey
 */

/** Les accès proposés par la console (`MODULE_KEY_ACCESS` de `shared/core/moduleKeys.ts` du module `id`). */
const MODULE_ACCESS = /** @type {Record<string, string>} */ ({ write: "lecture et écriture", sync: "synchronisation", read: "lecture" })

/** Ce qu'une clé lit de l'organisation, en mots ; rien si elle n'en lit rien. @param {string[]} reads */
export function orgReadsOf(reads) {
  const org = reads.includes("org.read")
  const billing = reads.includes("billing.read")
  if (org && billing) return "lit l'organisation et la facturation"
  return org ? "lit l'organisation" : billing ? "lit la facturation" : ""
}

const MODULE_NAMES = { analytics: "Statistiques", docs: "Documentation" }

/** `analytics keys list` et `docs keys list` : la liste de la console, en lecture (`moduleKeyList` du module `id`). */
export class ModuleKeysListCommand extends ApiCommand {
  /** @param {"analytics" | "docs"} module */
  constructor(module) {
    super(module, {
      name: `${module} keys list`,
      effect: "read",
      summary: `Liste les clés d'API de ${MODULE_NAMES[module]} de l'organisation : aperçu, état, nom, accès, lecture de l'organisation et de la facturation, dernier usage ; « en usage » marque la clé de l'appel. Clé « Lecture et écriture » (GET /api/v1/${module}/keys).`,
      examples: [`basalte ${module} keys list`, `basalte ${module} keys list --json`],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { token } = this.access(ctx, values)
    const page = /** @type {{ data: ModuleKey[] }} */ (await this.http(ctx, values)("/keys"))
    const rows = page.data.map((k) => [
      k.id,
      k.preview,
      k.status,
      k.name,
      MODULE_ACCESS[k.access] ?? k.access,
      orgReadsOf(k.orgReads),
      zurichDay(k.lastUsedAt) ?? "",
      isInUse(k.preview, token) ? "en usage" : "",
    ])
    ctx.output.list(page, rows, "")
    return EXIT.ok
  }
}

export class KeysRevokeCommand extends ApiCommand {
  constructor() {
    super("host", {
      name: "keys revoke",
      effect: "destructive",
      summary: "Révoque une clé d'API de Déploiements : l'API la refuse dès l'appel suivant (DELETE /api/v1/host/keys/{id}). La clé en usage ici se retire par `basalte logout`.",
      args: [{ name: "id", description: "identifiant de la clé (`basalte keys list`)" }],
      options: { yes: YES },
      examples: ["basalte keys revoke <id>", "basalte keys revoke <id> --yes --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const id = this.need(values, "id")
    const { token } = this.access(ctx, values)
    const http = this.http(ctx, values)
    const { data } = /** @type {{ data: Key[] }} */ (await withKeyRemedy(http("/keys")))
    const key = data.find((k) => k.id === id)
    if (key && isInUse(key.prefix, token)) {
      if (!values.yes)
        throw usageError(
          `${key.prefix} est la clé que cette commande utilise : la révoquer coupe la CLI ici.`,
          "La voie normale : `basalte logout`, qui la révoque et la retire du poste. Pour la révoquer quand même : --yes.",
        )
    } else await confirm(ctx, values, `Révoquer la clé ${key ? `${key.name} (${key.prefix})` : id} ? Ce qui s'en sert sera refusé.`, this.name)
    // Rejouée après une panne, la révocation répondrait 404 : seul un 429 se rejoue.
    const done = /** @type {{ id: string, revoked: true }} */ (await withKeyRemedy(http(`/keys/${encodeURIComponent(id)}`, { method: "DELETE", retry: "refused" })))
    ctx.output.done(done, `Clé ${key?.prefix ?? id} révoquée.`)
    return EXIT.ok
  }
}
