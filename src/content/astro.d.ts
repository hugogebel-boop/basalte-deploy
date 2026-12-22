export type Field = {
  /** `code` : lu par le code du site, jamais proposé dans la page. */
  type?: "text" | "rich" | "multiline" | "image" | "link" | "code" | "number"
  label?: string
  /** Ce que fait l'accent d'un texte enrichi, quand ce n'est pas un accent (« Masqué sur téléphone »). */
  accent?: string
  /** Longueur conseillée ; l'Espace HGDC prévient au-delà. */
  max?: number
  /** Valeurs permises. */
  options?: string[]
  /** Une liste dont la composition ne change pas : ni ajout, ni retrait, ni déplacement. */
  fixed?: boolean
  /** Absent de l'Espace HGDC. */
  hidden?: boolean
  /** Identifiant d'un élément neuf, tiré du champ voisin de ce nom à la publication (`slug` tiré de `name`). */
  from?: string
}

export type ContentOptions = {
  dir?: string
  locales?: string[]
  defaultLocale?: string
  files?: Record<string, string>
  fields?: Record<string, Field>
  media?: { dir: string; url: string }
  app?: string
}

/** Rend un site Astro modifiable depuis l'Espace HGDC, sans rien ajouter au site public. */
export default function basalteContent(options?: ContentOptions): { name: string; hooks: Record<string, any> }
