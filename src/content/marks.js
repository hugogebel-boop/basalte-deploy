// Repères du contenu modifiable. Dans la version modifiable d'un site (`_basalte/site`), chaque texte venu d'un fichier de
// contenu porte son adresse (`home#hero/title`) en caractères invisibles, de la zone à usage privé d'Unicode. Le pont de
// Espace HGDC (`app.hgdc.ch/contenu/pont.js`) les lit dans la page et les retire aussitôt. La version publique du site n'en
// contient jamais. Le pont relit ce format (`shared/content/marks.ts` de `hgdc`) : le changer, c'est changer les deux.

const OPEN = "\uE100"
const MIDDLE = "\uE101"
const CLOSE = "\uE102"
/** Un caractère ASCII de l'adresse, décalé dans la zone à usage privé. */
const SHIFT = 0xe000
const MARK = /\uE100([\uE020-\uE07E]*)\uE101([\s\S]*?)\uE102/g
const LEFTOVER = /\uE100[\uE020-\uE07E]*\uE101|[\uE020-\uE07E\uE100-\uE102]/g

/** Clés dont la valeur sert au code, jamais au lecteur. */
const CODE_KEYS = new Set(["id", "slug", "key", "kind", "type", "icon", "href", "url", "src", "image", "date", "lang", "code"])
/** Valeurs lues par du code plutôt que par une personne : adresse, date, couleur, identifiant en minuscules. */
const CODE_VALUES = [
  /^(?:\/|#|\.{1,2}\/|https?:|mailto:|tel:)/i,
  /^\d{4}-\d{2}(?:-\d{2})?(?:T.*)?$/,
  /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/,
  /^\S+\.(?:webp|avif|png|jpe?g|svg|gif|pdf|mp4|webm)$/i,
]

/** @typedef {{ type?: "text" | "rich" | "multiline" | "image" | "link" | "code" | "number" | undefined, label?: string | undefined, accent?: string | undefined, max?: number | undefined, options?: string[] | undefined, fixed?: boolean | undefined, hidden?: boolean | undefined, from?: string | undefined }} Field */
/** @typedef {Record<string, Field>} Fields */

/** Un segment d'adresse : `/`, `#`, `*`, `~` et ce qui n'est pas ASCII sont échappés. @param {string | number} key */
export const segment = (key) => encodeURIComponent(String(key)).replaceAll("*", "%2A").replaceAll("~", "%7E")

/** Le réglage d'une adresse : l'entrée exacte, sinon la première dont chaque `*` vaut un segment. @param {Fields} fields @param {string} path @returns {Field | undefined} */
export function fieldOf(fields, path) {
  if (Object.hasOwn(fields, path)) return fields[path]
  const parts = path.split(/[#/]/)
  for (const [pattern, field] of Object.entries(fields)) {
    if (!pattern.includes("*")) continue
    const wanted = pattern.split(/[#/]/)
    if (wanted.length === parts.length && wanted.every((part, i) => part === "*" || part === parts[i])) return field
  }
  return undefined
}

/** @param {string} path @param {string} text */
export function mark(path, text) {
  const address = Array.from(path, (char) => String.fromCharCode(SHIFT + char.charCodeAt(0))).join("")
  return `${OPEN}${address}${MIDDLE}${text}${CLOSE}`
}

/** Le texte sans aucun repère, même coupé par `slice` ou `split`. @param {string} text */
export const unmark = (text) => text.replace(MARK, "$2").replace(LEFTOVER, "")

/** L'adresse et le texte d'une valeur entièrement repérée, sinon `null`. @param {string} text */
export function readMark(text) {
  const match = /^\uE100([\uE020-\uE07E]*)\uE101([\s\S]*)\uE102$/.exec(text)
  if (!match) return null
  const path = Array.from(match[1] ?? "", (char) => String.fromCharCode(char.charCodeAt(0) - SHIFT)).join("")
  return { path, text: match[2] ?? "" }
}

/** Ce texte est-il lu par une personne ? @param {string | number} key @param {string} value @param {Field | undefined} field */
function isReadable(key, value, field) {
  if (field?.type === "code" || field?.type === "image" || field?.type === "link" || field?.type === "number" || field?.hidden || field?.options)
    return false
  if (value.trim() === "") return false
  if (field?.type) return true
  return !CODE_KEYS.has(String(key)) && !CODE_VALUES.some((pattern) => pattern.test(value))
}

/**
 * Le même document, chaque texte lisible entouré de son repère.
 * @param {string} file @param {unknown} value @param {Fields} fields
 */
export function markDocument(file, value, fields) {
  /** @param {unknown} node @param {string[]} trail @param {string | number} key @returns {unknown} */
  const walk = (node, trail, key) => {
    if (typeof node === "string") {
      const path = `${file}#${trail.join("/")}`
      return isReadable(key, node, fieldOf(fields, path)) ? mark(path, node) : node
    }
    // Un élément de liste garde la clé de sa liste : `slug: ["a"]` reste du code.
    if (Array.isArray(node)) return node.map((item, i) => walk(item, [...trail, String(i)], key))
    if (node !== null && typeof node === "object")
      return Object.fromEntries(Object.entries(node).map(([k, item]) => [k, walk(item, [...trail, segment(k)], k)]))
    return node
  }
  return walk(value, [], "")
}
