#!/usr/bin/env node
// hgdc : la CLI de l'Espace HGDC. `hgdc --help` liste les commandes.

import { main } from "./main.js"

process.exitCode = await main(process.argv.slice(2))
