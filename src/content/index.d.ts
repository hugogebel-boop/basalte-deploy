/** Le texte sans aucun repère de la version modifiable, avant de le comparer ou de le couper. */
export function unmark(text: string): string

/** Le lecteur d'un site en plusieurs langues : choisit la langue de chaque valeur traduite d'un fichier de contenu. */
export function localizer<L extends string>(
  locales: readonly L[],
  defaultLocale: L,
): <T>(data: unknown, locale: L) => T

/** `**gras**`, `*accent*`, `[lien](/page)` en HTML échappé, à poser par `set:html`. */
export function rich(text: string, style?: RichStyle): string

/** Les classes des balises rendues par `rich`, et la balise de l'accent (`em` par défaut). */
export type RichStyle = { strong?: string; em?: string; a?: string; emTag?: "em" | "span" }

/** Le même texte sans sa mise en forme. */
export function plain(text: string): string
