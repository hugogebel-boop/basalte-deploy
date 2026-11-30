// Tient lieu de `npx vercel build` dans les tests de l'exécutable : écrit un `.vercel/output` statique minimal.

import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const out = join(process.cwd(), ".vercel/output")
mkdirSync(join(out, "static"), { recursive: true })
writeFileSync(join(out, "config.json"), JSON.stringify({ version: 3 }))
writeFileSync(join(out, "static/index.html"), "<h1>Bonjour</h1>")
console.log(`faux vercel ${process.argv.slice(2).join(" ")}`)
