// `@hgdc/cli/content` : ce qu'un composant du site appelle pour lire son contenu. Sans dépendance ni module de Node : sert
// aussi dans le navigateur.

import { mark, readMark, segment, unmark } from "./marks.js"

export { unmark }

/**
 * Le lecteur d'un site en plusieurs langues. Dans un fichier de contenu, un objet dont toutes les clés sont des langues du
 * site (`{ "fr": "…", "en": "…" }`) est une valeur traduite ; tout le reste est commun aux langues. Une traduction vide
 * prend le texte de la langue par défaut.
 * @template {string} L
 * @param {readonly L[]} locales @param {L} defaultLocale
 */
export function localizer(locales, defaultLocale) {
  const known = new Set(/** @type {readonly string[]} */ (locales))
  /** @param {object} node */
  const isTranslated = (node) => {
    const keys = Object.keys(node)
    return keys.length > 0 && keys.every((key) => known.has(key))
  }
  /** @param {unknown} node */
  const isEmpty = (node) =>
    node === undefined || node === null || (typeof node === "string" && node.trim() === "") || (Array.isArray(node) && !node.length)

  /** @param {unknown} node @param {L} locale @returns {unknown} */
  const read = (node, locale) => {
    if (Array.isArray(node)) return node.map((item) => read(item, locale))
    if (node === null || typeof node !== "object") return node
    if (!isTranslated(node)) return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, read(v, locale)]))
    const values = /** @type {Record<string, unknown>} */ (node)
    if (!isEmpty(values[locale])) return read(values[locale], locale)
    const fallback = read(values[defaultLocale], locale)
    // Le texte vient de l'autre langue, mais c'est la traduction manquante qu'on veut écrire en cliquant dessus.
    const marked = typeof fallback === "string" ? readMark(fallback) : null
    return marked ? mark(marked.path.replace(/[^/#]*$/, locale), marked.text) : fallback
  }
  /** @template T @param {unknown} data @param {L} locale @returns {T} */
  return (data, locale) => /** @type {T} */ (read(data, locale))
}

const ESCAPES = /** @type {Record<string, string>} */ ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })
/** @typedef {{ strong?: string, em?: string, a?: string, emTag?: "em" | "span" }} RichStyle */

/** @param {string} text */
const escape = (text) => text.replace(/[&<>"]/g, (char) => ESCAPES[char] ?? char)
const SAFE_LINK = /^(?:https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i

/**
 * Un texte enrichi en HTML : `**gras**`, `*accent*`, `[lien](/page)`, et un retour à la ligne. Rien d'autre ; tout HTML
 * écrit dans le texte est échappé. S'emploie avec `set:html`. Le pont de l'Espace HGDC relit ce HTML : mêmes règles que
 * `shared/content/rich.ts` de `hgdc`.
 *
 * Dans la version modifiable, le repère dit aussi comment les balises ont été rendues (`adresse~réglages`) : le pont peut
 * ainsi poser un nouvel accent identique aux autres.
 * @param {string} text
 * @param {RichStyle} [style] classes des balises rendues, et la balise de l'accent
 */
export function rich(text, style = {}) {
  const marked = readMark(text)
  if (marked) return mark(`${marked.path}~${segment(JSON.stringify(style))}`, toHtml(marked.text, style))
  return toHtml(text, style)
}

/** @param {string} text @param {RichStyle} style */
function toHtml(text, style) {
  const accent = style.emTag ?? "em"
  /** @param {"strong" | "em" | "a"} tag */
  const css = (tag) => (style[tag] ? ` class="${escape(style[tag])}"` : "")
  return escape(text)
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (whole, label, href) =>
      SAFE_LINK.test(href) ? `<a href="${href}"${css("a")}>${label}</a>` : whole,
    )
    .replace(/\*\*([^*\n]+)\*\*/g, `<strong${css("strong")}>$1</strong>`)
    .replace(/\*([^*\n]+)\*/g, `<${accent}${css("em")}>$1</${accent}>`)
    .replaceAll("\n", "<br>")
}

/** Le même texte sans sa mise en forme, pour un titre de page ou un attribut. @param {string} text */
export const plain = (text) => text.replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1").replace(/\*{1,2}([^*\n]+)\*{1,2}/g, "$1")
