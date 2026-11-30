#!/usr/bin/env node
// basalte : la CLI de Basalte. `basalte --help` liste les commandes.

import { main } from "./main.js"

process.exitCode = await main(process.argv.slice(2))
