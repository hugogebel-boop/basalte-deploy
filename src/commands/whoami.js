import { DEFAULT_API } from "../api.js"
import { Command, stringOf } from "../command.js"
import { EXIT } from "../errors.js"
import { zurich } from "../format.js"
import { checkKey } from "../key-check.js"
import { fetchMe } from "../me.js"
import { isPersonal, KEY_MODULES, keysByModule, maskToken, missingKey, savedKey } from "../token.js"

/** Une échéance plus proche que ceci est signalée. */
const SOON_MS = 14 * 24 * 3600 * 1000

/** Les portées complètes de chaque module (`FULL_KEY_SCOPES` de `shared/core/permissions.ts` du module `id`). */
const FULL = /** @type {Record<string, string[]>} */ ({
  host: ["host.admin"],
  mail: ["mail.read", "mail.write", "mail.send"],
  status: ["status.write"],
  analytics: ["analytics.write"],
  docs: ["docs.write"],
})
const WORDS = /** @type {Record<string, string>} */ ({
  read: "lecture",
  write: "écriture",
  deploy: "déploiement",
  send: "envoi",
  sync: "synchronisation",
  admin: "administration",
})

/**
 * L'accès d'une clé en mots : « accès complet », sinon ses portées du module (« lecture, envoi »).
 * @param {string} module
 * @param {string[]} scopes
 */
export function accessOf(module, scopes) {
  const own = scopes.filter((scope) => scope.startsWith(`${module}.`))
  if ((FULL[module] ?? []).every((scope) => own.includes(scope)) && own.length) return "accès complet"
  return own.map((scope) => WORDS[scope.slice(module.length + 1)] ?? scope).join(", ") || "aucun"
}

/**
 * L'échéance en mots, avec un avertissement à moins de 14 jours.
 * @param {string | null} expires
 * @param {number} now
 */
function expiryOf(expires, now) {
  if (!expires) return "jamais"
  const left = new Date(expires).getTime() - now
  if (Number.isNaN(left) || left >= SOON_MS) return zurich(expires)
  const days = Math.max(0, Math.ceil(left / (24 * 3600 * 1000)))
  return `${zurich(expires)} (dans ${days} jour${days > 1 ? "s" : ""} : pense à la remplacer)`
}

export class WhoamiCommand extends Command {
  constructor() {
    super({
      name: "whoami",
      effect: "read",
      summary:
        "Dit, pour chaque clé trouvée (masquée), d'où elle vient et ce que l'API en dit : organisation, accès, lecture de l'organisation et de la facturation, échéance (GET /api/v1/whoami). Code 3 si une clé est refusée.",
      options: {
        api: { type: "string", description: `adresse de l'API (défaut : ${DEFAULT_API})`, env: "BASALTE_API", mcp: false },
      },
      examples: ["basalte whoami", "basalte whoami --json"],
    })
  }

  /** @param {import("../command.js").Context} ctx @param {import("../command.js").Values} values */
  async run(ctx, values) {
    const { env, output } = ctx
    const found = keysByModule(env)
    if (!found.length) throw missingKey(env)
    const api = stringOf(values.api) ?? env.BASALTE_API ?? DEFAULT_API
    const personal = found.find((key) => isPersonal(key.token))
    if (personal) return await personalWhoami(ctx, api, personal)
    const checks = await Promise.all(found.map(({ token }) => checkKey({ token, api, trace: output.trace })))
    const now = Date.now()
    const keys = found.map(({ module, token, source }, index) => {
      const check = /** @type {import("../key-check.js").KeyCheck} */ (checks[index])
      return { module, key: maskToken(token), source, status: check.status, whoami: check.status === "valid" ? check.whoami : null }
    })
    const blocks = found.map(({ module, token, source }, index) => {
      const check = /** @type {import("../key-check.js").KeyCheck} */ (checks[index])
      const head = `${KEY_MODULES[module]} : clé ${maskToken(token)}, lue dans ${source}`
      if (check.status === "invalid") return `${head}.\n  Refusée par l'API : clé inconnue, révoquée ou échue.`
      if (check.status === "unchecked") return `${head}.\n  Pas vérifiée : l'API n'a pas répondu (${check.reason.split("\n")[0]}).`
      const w = check.whoami
      /** @type {[string, string][]} */
      const pairs = [
        ["Organisation", w.organization.name],
        ["Nom de la clé", `${w.key.name} (${w.key.preview})`],
        ["Accès", accessOf(w.module, w.scopes)],
        ["Lit l'organisation", w.org_reads ? "oui" : "non"],
        ["Lit la facturation", w.billing_reads ? "oui" : "non"],
        ...(w.project ? /** @type {[string, string][]} */ ([["Projet", w.project]]) : []),
        ["Expire le", expiryOf(w.expires_at, now) ?? "jamais"],
      ]
      const width = Math.max(...pairs.map(([label]) => label.length))
      return [`${head}.`, ...pairs.map(([label, value]) => `  ${label.padEnd(width)} : ${value}`)].join("\n")
    })
    output.result({ keys }, blocks.join("\n\n"))
    return keys.some((k) => k.status === "invalid") ? EXIT.auth : EXIT.ok
  }
}

/**
 * Un jeton personnel : la personne, l'échéance du jeton, ses organisations et celle par défaut.
 * @param {import("../command.js").Context} ctx @param {string} api @param {{ token: string, source: string }} found
 */
async function personalWhoami(ctx, api, found) {
  const me = await fetchMe({ api, token: found.token, trace: ctx.output.trace })
  const current = ctx.env.BASALTE_ORG || savedKey(ctx.env)?.organization || null
  const admin = me.organizations.filter((org) => org.admin)
  const lines = [
    `Jeton personnel ${maskToken(found.token)}, lu dans ${found.source}`,
    `  Personne          : ${me.user.name} (${me.user.email})${me.user.staff ? ", équipe HGDC" : ""}`,
    `  Expire le         : ${expiryOf(me.token.expires_at, Date.now())}, renouvelé à chaque usage`,
    `  Organisations     : ${admin.map((org) => org.slug).join(", ") || "aucune où tu es admin"}`,
    `  Par défaut        : ${current ?? "aucune (basalte switch <slug>)"}`,
  ]
  ctx.output.result(
    { kind: "personal", key: maskToken(found.token), source: found.source, user: me.user, expires_at: me.token.expires_at, organizations: me.organizations, organization: current },
    lines.join("\n"),
  )
  return EXIT.ok
}
