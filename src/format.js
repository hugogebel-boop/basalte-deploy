// Nombres, montants, durées et dates de la sortie texte. Les nombres sans Intl : le séparateur des milliers suivrait
// l'ICU du moteur ; ici toujours l'apostrophe, comme en Suisse (« 1'000 »). Les dates à l'heure de Zurich, le fuseau
// des clients de l'Espace HGDC.

/**
 * Un nombre avec ses milliers séparés par une apostrophe et `decimals` chiffres après le point.
 * @param {number} value
 * @param {number} [decimals]
 */
export function grouped(value, decimals = 0) {
  const [whole = "0", fraction] = Math.abs(value).toFixed(decimals).split(".")
  const sign = value < 0 && Number(Math.abs(value).toFixed(decimals)) !== 0 ? "-" : ""
  return `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, "'")}${fraction ? `.${fraction}` : ""}`
}

/** Un montant en centimes, en francs : `1'000.00 CHF`. @param {number} cents */
export const chf = (cents) => `${grouped(cents / 100, 2)} CHF`

/** Une part de 0 à 1 en pour cent, une décimale. @param {number} share */
export const percentOf = (share) => `${(share * 100).toFixed(1)} %`

/** Une durée en secondes : `45 s`, `2 min 05 s`, `1 h 02 min`. @param {number} seconds */
export function durationOf(seconds) {
  const s = Math.round(seconds)
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`
}

const ZURICH = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Zurich",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
})

/**
 * Un instant (millisecondes ou ISO 8601) à l'heure de Zurich, `2026-12-01 14:05` ; `null` sans instant.
 * @param {number | string | null | undefined} time
 */
export function zurich(time) {
  if (time === null || time === undefined || time === "") return null
  const date = new Date(time)
  return Number.isNaN(date.getTime()) ? String(time) : ZURICH.format(date)
}

/** Le jour seul, à Zurich : `2026-12-01`. @param {number | string | null | undefined} time */
export const zurichDay = (time) => zurich(time)?.slice(0, 10) ?? null

/** L'heure seule, à Zurich : `14:05`. @param {number | string | null | undefined} time */
export const zurichTime = (time) => zurich(time)?.slice(11) ?? null
