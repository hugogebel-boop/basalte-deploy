// Un lecteur CSV selon la RFC 4180, sans dépendance : champs entre guillemets (virgules, sauts de ligne et `""`
// dedans), fins de ligne CRLF, LF ou CR, BOM retiré. Le séparateur est la virgule ; un en-tête sans virgule mais avec des
// points-virgules (export d'Excel en Suisse) fait du point-virgule le séparateur. Une ligne vide est sautée.

import { usageError } from "./errors.js"

/**
 * Les enregistrements d'un texte CSV, chacun avec la ligne du fichier où il commence (à partir de 1).
 * @param {string} text
 * @returns {{ cells: string[], line: number }[]}
 */
export function parseCsv(text) {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text
  const separator = separatorOf(source)
  /** @type {{ cells: string[], line: number }[]} */
  const records = []
  /** @type {string[]} */
  let cells = []
  let cell = ""
  let line = 1
  let start = 1
  let quoted = false
  // Un champ fermé par un guillemet ne prend plus rien avant le séparateur ou la fin de ligne.
  let closed = false
  const endRecord = () => {
    cells.push(cell)
    if (cells.length > 1 || cells[0] !== "") records.push({ cells, line: start })
    cells = []
    cell = ""
    closed = false
  }
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"'
        i++
      } else if (char === '"') {
        quoted = false
        closed = true
      } else {
        if (char === "\n" || (char === "\r" && source[i + 1] !== "\n")) line++
        cell += char
      }
    } else if (char === separator) {
      cells.push(cell)
      cell = ""
      closed = false
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && source[i + 1] === "\n") i++
      endRecord()
      line++
      start = line
    } else if (closed) {
      throw usageError(`CSV illisible, ligne ${line} : du texte suit un guillemet fermant.`, 'Entoure tout le champ de guillemets, et double un guillemet à l\'intérieur : "".')
    } else if (char === '"' && cell === "") quoted = true
    else cell += char
  }
  if (quoted) throw usageError(`CSV illisible : guillemet ouvert ligne ${start} et jamais fermé.`, "Ferme le champ par un guillemet.")
  if (cell !== "" || cells.length) endRecord()
  return records
}

/** Le séparateur, lu sur la première ligne hors guillemets. @param {string} text */
function separatorOf(text) {
  let quoted = false
  let commas = 0
  let semicolons = 0
  for (const char of text) {
    if (char === '"') quoted = !quoted
    else if (!quoted && (char === "\n" || char === "\r")) break
    else if (!quoted && char === ",") commas++
    else if (!quoted && char === ";") semicolons++
  }
  return commas === 0 && semicolons > 0 ? ";" : ","
}
