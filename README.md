# basalte-deploy

Construit un projet et le déploie sur Déploiements, le module d'hébergement de Basalte.

L'outil fait, dans l'ordre :

1. il lit les réglages du projet (framework, commandes, version de Node) et ses variables d'environnement ;
2. il ouvre un build dans Déploiements, qui suit le journal dans la console ;
3. il lance `vercel build` hors ligne, qui produit `.vercel/output` (Build Output API v3) ;
4. il envoie les fichiers que Déploiements n'a pas encore, adressés par leur SHA-1 ;
5. il crée le déploiement et suit son journal jusqu'à « prêt » ou « en erreur ».

Il ne parle qu'à l'API de build de Déploiements (`https://actions.account.hgdc.ch/api/v1/host/…`). La CLI Vercel ne
sert qu'à construire : elle ne reçoit ni la clé ni aucune adresse.

## Dans GitHub Actions

```yaml
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@820762786026740c76f36085b0efc47a31fe5020 # v7.0.0
        with:
          node-version: 24
      - uses: hugogebel-boop/basalte-deploy@71bb6040e29a456ef45a42a9c9a8b6114246bc9b # v0.1.2
        with:
          token: ${{ secrets.BASALTE_TOKEN }}
          project: mon-site
          production: ${{ github.ref == 'refs/heads/main' }}
```

| Entrée              | Rôle                                                       | Par défaut                        |
| ------------------- | ---------------------------------------------------------- | --------------------------------- |
| `token`             | clé du projet, gardée en secret du dépôt                  | obligatoire                       |
| `project`           | identifiant, slug ou nom du projet                         | obligatoire                       |
| `production`        | `true` pour la production, sinon preview                   | `false`                           |
| `branch`            | branche montrée dans la console ; à donner sous `repository_dispatch` | celle du run              |
| `working-directory` | dossier qui contient `package.json`                        | `.`                               |
| `api`               | adresse de l'API de build                                  | `https://actions.account.hgdc.ch` |

Sorties : `url`, `deployment`, `status` (`ready`, `error` ou `canceled`). L'étape échoue si le déploiement ne finit
pas prêt.

Node 22 au moins doit être installé avant l'action (`actions/setup-node`).

## Depuis un poste

Pour un projet sans dépôt GitHub, la même commande, sans installation :

```sh
BASALTE_TOKEN=<clé du projet> npx --yes github:hugogebel-boop/basalte-deploy#v0.1.2 --project mon-site --prod
```

Sous PowerShell :

```powershell
$env:BASALTE_TOKEN = "<clé du projet>"; npx --yes github:hugogebel-boop/basalte-deploy#v0.1.2 --project mon-site --prod
```

Options : `--project`, `--prod`, `--branch <branche>`, `--cwd <dossier>`, `--api <adresse>`, `--help`. La clé se lit toujours dans
`BASALTE_TOKEN`, jamais en argument : un argument se lit dans la liste des processus de la machine.

## Ce que l'outil garantit

- La clé ne passe jamais au build : un paquet installé ou un script ne peut ni déployer ni lire d'autres variables.
  Dans l'action, elle arrive par un fichier du job, lu puis retiré, jamais par l'environnement de l'étape qui
  construit : un processus peut lire l'environnement de départ de ses parents.
- Sur un runner, le cache de npm (et la CLI Vercel que `npx` y range) reste dans le dossier temporaire du job : un
  runner auto-hébergé partagé entre dépôts ne garde rien d'un build à l'autre.
- L'étape de l'action est `node` lui-même : une annulation lui arrive, et le build est noté annulé.
- Les variables du projet passent au build par l'environnement du processus, jamais par un fichier sur le disque.
- Dans GitHub Actions, la clé et les valeurs des variables sensibles sont masquées dans le journal.
- Un `.vercel/project.json` déjà présent est remis tel quel après le build.
- Un `basalte.json` (contenu d'un `vercel.json`) passe au build sous le nom `vercel.json`, puis reprend son nom. Les
  deux fichiers ensemble : refusé.
- Chaque appel a un délai. Une lecture, un envoi de fichier ou une erreur 5xx se rejouent, quatre essais au plus ; une
  création de déploiement ne se réessaie que sur un 429, puisqu'elle a pu avoir lieu.
- Un refus de l'API s'affiche avec son statut, son motif et le message de chaque champ refusé.
- Un build raté ou annulé est marqué comme tel dans la console.

## Développer

```sh
npm ci
npm run check   # types (tsc strict sur le JavaScript) et tests
```

Aucune dépendance d'exécution : Node seul. Les tests montent une fausse API en local.

Les versions sont des étiquettes `vX.Y.Z`. Le paquet n'est pas publié sur npm.

## Licence

MIT.
