// Donne à `package.json` l'ancien nom du paquet, `basalte`, avec ses deux commandes. La publication (`release.yml`) le lance
// après avoir publié `@hgdc/cli` : le même code part sous les deux noms, et `npx basalte …`, `basalte/content` et
// `basalte/astro` continuent de marcher. À ne lancer que là : `package.json` change sur place.

import { readFileSync, writeFileSync } from "node:fs"

const file = new URL("../package.json", import.meta.url)
const pack = JSON.parse(readFileSync(file, "utf8"))

pack.name = "basalte"
pack.description = "Ancien nom de la CLI hgdc : même code, même version. Prends plutôt `npx @hgdc/cli`."
pack.bin = { basalte: "src/cli.js", "basalte-deploy": "src/alias.js" }

writeFileSync(file, `${JSON.stringify(pack, null, 2)}\n`)
