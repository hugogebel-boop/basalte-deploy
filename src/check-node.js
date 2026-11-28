// Node 22 au moins : fetch, parseArgs et les flux web dont l'outil se sert.
const major = Number(process.versions.node.split(".")[0])
if (major < 22) {
  console.error(`basalte-deploy demande Node 22 ou plus (trouvé ${process.versions.node}) : ajoute actions/setup-node avant.`)
  process.exit(1)
}
