#!/usr/bin/env node
// basalte-deploy : ancien nom, gardé pour les appels existants. Vaut `basalte deploy`.

import { main } from "./main.js"

process.exitCode = await main(["deploy", ...process.argv.slice(2)])
