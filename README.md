# hgdc

La CLI de l'Espace HGDC. Elle déploie un projet sur Déploiements, le module d'hébergement de l'Espace HGDC, gère ses
déploiements, ses variables et ses noms de domaine, envoie et retrouve des e-mails par E-mails, pilote les moniteurs de
Surveillance, lit les sites de Statistiques, gère les docs de Documentation, et lit l'organisation et sa facturation.

La CLI s'appelait `basalte` jusqu'à la version 0.21 : voir [Ancien nom](#ancien-nom). Le dépôt garde son nom
(`basalte-deploy`), l'action GitHub aussi.

`hgdc deploy` fait, dans l'ordre :

1. il lit les réglages du projet (framework, commandes, version de Node) et ses variables d'environnement ;
2. il ouvre un build dans Déploiements, qui suit le journal dans la console ;
3. il lance `vercel build` hors ligne, qui produit `.vercel/output` (Build Output API v3) ;
4. il envoie les fichiers que Déploiements n'a pas encore, adressés par leur SHA-1 ;
5. il crée le déploiement et suit son journal jusqu'à « prêt » ou « en erreur ».

`deploy` ne parle qu'à l'API de build de Déploiements (`https://actions.account.hgdc.ch/api/v1/host/…`). La CLI Vercel ne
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
          token: ${{ secrets.HGDC_TOKEN }}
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

## Installer

Le paquet `@hgdc/cli` est sur npm, publié depuis ce dépôt par GitHub Actions avec sa provenance (`npm view @hgdc/cli`).
Node 22 au moins.

```sh
npx @hgdc/cli --help   # sans installation
npm i -g @hgdc/cli    # la commande hgdc, partout
```

## Se connecter

```sh
hgdc login
```

La CLI affiche un code et ouvre `https://app.hgdc.ch/appareil` (`--no-browser` pour seulement l'afficher). Tu
recopies le code, puis tu autorises (l'application peut te redemander ton mot de passe). La CLI reçoit un **jeton
personnel** (`hgdc_pat_…`), une seule fois, et l'enregistre dans `~/.config/hgdc/auth.json` (lisible par toi seul).
Il vaut pour toutes les organisations dont tu es admin, avec tes droits, pendant 90 jours renouvelés à chaque usage. Il
se retire par `hgdc logout`, ou dans ton compte, page Appareils, carte « CLI connectées ».

L'organisation se choisit à chaque commande, dans cet ordre : `--org <slug>`, `HGDC_ORG`, l'organisation du dossier
(notée par `hgdc link`), puis celle par défaut :

```sh
hgdc orgs                 # tes organisations, la marque * est celle par défaut
hgdc switch kfisa         # l'organisation par défaut
hgdc status monitors list --org hgdc
```

Avec une seule organisation où tu es admin, `hgdc login` la choisit d'office.

### Clé d'un seul module (CI)

```sh
hgdc login --module analytics
```

Avec `--module`, la page propose l'ancienne clé d'API : une organisation, un module (Déploiements, E-mails,
Surveillance, Statistiques ou Documentation), un accès et une durée (30, 90 ou 365 jours). La clé se retrouve dans les
clés d'API du module, sous le nom « CLI hgdc », où elle se révoque. Une clé d'un autre module est révoquée tout de
suite, et rien n'est enregistré (code 3). Avec `--token-stdin`, `--module` note le module de la clé collée. Pour la CI,
c'est cette clé qu'il faut : elle ne vaut que pour son organisation et son module.

Avec l'accès complet d'un module, la page propose deux cases, décochées par défaut : « Lire l'organisation » (pour
`hgdc org`) et « Lire la facturation » (pour `hgdc billing`). Un jeton personnel les a toujours.

Hors terminal (CI, agent), `hgdc login` refuse : donne la clé par `HGDC_TOKEN`, ou par l'entrée standard avec
`hgdc login --token-stdin`.

## Depuis un poste

Pour un projet sans dépôt GitHub :

```sh
HGDC_TOKEN=<clé du projet> npx @hgdc/cli deploy --project mon-site --prod
```

Sous PowerShell :

```powershell
$env:HGDC_TOKEN = "<clé du projet>"; npx @hgdc/cli deploy --project mon-site --prod
```


## Lier un dossier à un projet

```sh
hgdc link                       # liste les projets que la clé voit et demande lequel
hgdc link --project mon-site    # sans question, aussi hors terminal
```

`hgdc link` vérifie auprès de l'API que la clé voit le projet, puis écrit `.hgdc/project.json` dans le dossier
courant : l'identifiant du projet, et l'adresse de l'API si ce n'est pas celle par défaut. Le fichier ne porte aucune
clé. Si le dossier a un `.gitignore` qui n'ignore pas encore `.hgdc/`, la commande l'y ajoute et le dit ; elle n'en
crée jamais. `hgdc unlink` retire le lien le plus proche, et dit s'il n'y en avait pas.

Le projet d'une commande se lit dans cet ordre :

1. `--project` ;
2. `HGDC_PROJECT` ;
3. le `.hgdc/project.json` le plus proche, en remontant depuis le dossier courant (depuis `--cwd` pour `deploy`),
   jusqu'à la racine ou au premier dossier qui contient `.git`.

Avec `--debug`, en texte, la CLI dit quand le projet vient du lien. Un lien qui vise une autre API que celle de la
commande est refusé (code 2) : passe `--api` ou `HGDC_API` pour la confirmer. La clé ne part ainsi jamais vers une
adresse lue dans un fichier du dossier, par exemple celui d'un dépôt cloné. L'action GitHub donne toujours le projet,
le lien n'y change rien.

## Commandes

| Commande                         | Rôle                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| `hgdc deploy`                 | construit et déploie (`--project`, `--prod`, `--branch`, `--cwd`, `--api`)                 |
| `hgdc whoami`                 | éprouve chaque clé trouvée : organisation, accès, lecture de l'organisation et de la facturation, échéance |
| `hgdc login`                  | se connecte par l'application et enregistre la clé reçue (`--module`, `--no-browser`, `--token-stdin`) |
| `hgdc logout`                 | révoque la clé enregistrée et la retire du poste (`--api`)                                 |
| `hgdc link`                   | lie le dossier à un projet, `.hgdc/project.json` (`--project`, `--api`)                 |
| `hgdc unlink`                 | retire le lien du dossier                                                                  |
| `hgdc projects list`          | liste les projets que la clé voit                                                          |
| `hgdc projects get` | montre les réglages de build du projet (`--project`) |
| `hgdc projects create <nom>` | crée un projet et écrit son slug (`--framework`, `--node-version`, `--root-directory`, `--install-command`, `--build-command`, `--output-directory`) |
| `hgdc projects update` | change le nom et les réglages de build ; une option absente garde sa valeur (`--project`, `--name` et les options de `create`) |
| `hgdc projects delete` | supprime le projet (`--project` ; hors terminal, `--confirm <slug>` et `--yes`) |
| `hgdc projects git repos` | liste les dépôts des installations GitHub de l'organisation, importables ou déjà importés |
| `hgdc projects git detect` | déduit les réglages d'un dépôt pour l'import (`--installation`, `--repo`) |
| `hgdc projects git import` | importe un dépôt : projet, clé de dépôt, secret, workflow et PR ; écrit l'adresse de la PR (`--installation`, `--repo`, `--name`, `--branch`, `--framework`, `--node-version`, `--root-directory`, `--install-command`, `--build-command`, `--output-directory`) |
| `hgdc projects git workflow` | repose le workflow à jour par une PR, avec une clé de dépôt neuve (`--project`) |
| `hgdc projects git disconnect` | débranche le dépôt GitHub, ses clés de dépôt révoquées (`--project`, `--yes`) |
| `hgdc projects git detach` | délie le dépôt de l'éditeur de la documentation ; admins (`--project`, `--yes`) |
| `hgdc projects retention get` | montre les durées de conservation des déploiements (`--project`) |
| `hgdc projects retention set` | change ces durées, en jours ou `never` ; admins (`--project`, `--canceled`, `--errored`, `--preview`, `--production`) |
| `hgdc deployments list`       | liste les déploiements, « en ligne » marque la production (`--project`, `--target`, `--limit`, `--cursor`) |
| `hgdc deployments get <id>`   | montre un déploiement : état, cible, adresse, branche, commit, date, erreur (`--project`, `--wait`, `--interval`, `--timeout`) |
| `hgdc deployments promote <id>` | met un déploiement prêt en production (`--project`, `--yes`)                        |
| `hgdc deployments rollback`   | remet la version de production précédente, ou celle de `--to` ; dans un terminal, propose la liste (`--project`, `--yes`) |
| `hgdc deployments rollback-targets` | liste les versions de production prêtes vers lesquelles revenir (`--project`) |
| `hgdc deployments cancel <id>` | annule un build en file ou en cours (`--project`) |
| `hgdc deployments redeploy <id>` | relance un déploiement et écrit l'adresse du nouveau (`--project`, `--wait`, `--interval`, `--timeout`) |
| `hgdc deployments delete <id>` | supprime un déploiement et son adresse (`--project`, `--yes`) |
| `hgdc domains list` | liste les domaines du projet : état, ce qu'il sert, certificat (`--project`) |
| `hgdc domains get <domaine>` | montre un domaine et ses enregistrements DNS (`--project`) |
| `hgdc domains add <nom>` | ajoute un domaine et écrit les enregistrements DNS à créer (`--project`, `--www`, `--redirect-to`, `--status`, `--branch`, `--wait`) |
| `hgdc domains check <domaine>` | relance la vérification DNS et TLS ; code 0 si vérifié, 1 sinon (`--project`, `--wait`, `--interval`, `--timeout`) |
| `hgdc domains set <domaine>` | change ce que sert le domaine (`--project`, `--site`, `--branch` ou `--redirect-to` et `--status`) |
| `hgdc domains remove <domaine>` | retire un domaine du projet (`--project`, `--yes`) |
| `hgdc logs <id>`              | écrit le journal d'un déploiement ; `--follow` le suit jusqu'à la fin (`--project`)      |
| `hgdc env list`               | liste les variables : nom, environnements, type, jamais une valeur (`--project`)         |
| `hgdc env set <nom>`          | pose une variable, valeur sur l'entrée standard ou par `--from-file` (`--project`, `--target` répétable, `--sensitive`, `--comment`) |
| `hgdc env remove <nom>`       | retire une variable (`--project`, `--target`, `--yes`)                                  |
| `hgdc env get <nom>` | affiche la valeur d'une variable ordinaire sur stdout, jamais une sensible (`--project`, `--target`) ; équipe HGDC |
| `hgdc env audit` | montre qui a changé quelle variable, et quand, jamais une valeur (`--project`) |
| `hgdc keys list` | liste les clés d'API de Déploiements de l'organisation ; « en usage » marque la tienne |
| `hgdc keys revoke <id>` | révoque une clé (`--yes`) |
| `hgdc keys create` | crée une clé de Déploiements, rendue une fois sur stdout (`--name`, `--scope`, `--project`, `--expires`, `--read-org`, `--read-billing`) ; équipe HGDC |
| `hgdc mail send`              | envoie un e-mail (`--from`, `--to`, `--cc` et `--bcc` répétables, `--subject`, `--text`, `--html` ou `--html-file`, ou `--template` et `--var clé=valeur` répétable, `--reply-to`, `--tag nom=valeur`, `--header "Nom: valeur"` et `--attach <fichier>` répétables, `--scheduled-at`, `--idempotency-key`), ou un lot de 100 au plus (`--batch <fichier.json>`) |
| `hgdc mail list`              | liste les e-mails envoyés (`--limit`, `--after` ou `--before`)                             |
| `hgdc mail get <id>`          | montre un e-mail, son état et son contenu                                                  |
| `hgdc mail cancel <id>` | annule un e-mail programmé |
| `hgdc mail reschedule <id>` | déplace un e-mail programmé (`--at`) |
| `hgdc mail account` | montre le quota et les envois du jour, les pauses, la validation, la conservation |
| `hgdc mail domains list` | liste les domaines d'envoi et leur état |
| `hgdc mail domains get <domaine>` | montre un domaine d'envoi et ses enregistrements DNS |
| `hgdc mail domains add <nom>` | ajoute un domaine d'envoi et écrit les enregistrements DNS à créer |
| `hgdc mail domains verify <domaine>` | vérifie les enregistrements tout de suite ; code 0 si vérifié, 1 sinon (`--wait`, `--interval`, `--timeout`) |
| `hgdc mail domains project <domaine>` | relie le domaine à un projet de l'Espace HGDC (`--project <id>` ou `--none`) |
| `hgdc mail domains remove <domaine>` | retire un domaine d'envoi (`--yes`) |
| `hgdc mail contacts list` | liste les contacts (`--limit`, `--after` ou `--before`) |
| `hgdc mail contacts get <id>` | montre un contact (identifiant ou adresse) et ses propriétés |
| `hgdc mail contacts add` | ajoute un contact (`--email`, `--first-name`, `--last-name`, `--unsubscribed`, `--property clé=valeur` et `--list` répétables) |
| `hgdc mail contacts update <id>` | change un contact (mêmes options, plus `--subscribed`) |
| `hgdc mail contacts status <id> <statut>` | abonne (`subscribed`) ou désabonne (`unsubscribed`) un contact à la main |
| `hgdc mail contacts remove <id>` | supprime un contact (`--yes`) |
| `hgdc mail contacts import <fichier>` | importe un CSV ou un JSON par lots de 500 (`--list`, `--skip-invalid`, `--from-row`, `--dry-run`) |
| `hgdc mail contacts fields` | liste les propriétés libres des contacts, utilisables en variables |
| `hgdc mail lists list` | liste les listes de contacts et leur taille (`--limit`, `--after` ou `--before`) |
| `hgdc mail lists add` | crée une liste (`--name`) |
| `hgdc mail lists remove <id>` | supprime une liste (`--yes`) |
| `hgdc mail templates list` | liste les modèles |
| `hgdc mail templates get <id>` | montre un modèle : objet, variables, texte |
| `hgdc mail templates create` | crée un modèle et écrit son identifiant (`--name`, `--subject`, `--preview-text`, `--from`, `--reply-to`, `--html` ou `--html-file`, `--text`, ou `--from-template`, `--from-broadcast`) |
| `hgdc mail templates update <id>` | change un modèle ; une option absente garde sa valeur (mêmes options, sans copie) |
| `hgdc mail templates remove <id>` | supprime un modèle (`--yes`) |
| `hgdc mail brands get` | montre la marque des e-mails : nom, couleurs, police, logo |
| `hgdc mail brands set` | change la marque ; `""` efface un texte (`--name`, `--website`, `--description`, `--voice`, `--address`, `--font`, `--primary` avec `--background` et `--text`, `--accent`, `--logo <image>` ou `--no-logo`) |
| `hgdc mail assets list` | liste les images de la médiathèque et leur adresse publique |
| `hgdc mail assets remove <id>` | supprime une image ; les e-mails partis la perdent aussi (`--yes`) |
| `hgdc mail broadcasts list` | liste les campagnes (`--limit`, `--after` ou `--before`) |
| `hgdc mail broadcasts get <id>` | montre une campagne |
| `hgdc mail broadcasts create` | crée une campagne en brouillon (`--from`, `--subject`, `--list-id`, `--template-id`, `--html` ou `--html-file`, `--text`…) |
| `hgdc mail broadcasts update <id>` | change un brouillon (options de `create`, sauf `--template-id` ; `--list-id ""` vise tous les contacts abonnés) |
| `hgdc mail broadcasts remove <id>` | supprime un brouillon (`--yes`) |
| `hgdc mail broadcasts duplicate <id>` | copie une campagne en un nouveau brouillon et écrit son identifiant |
| `hgdc mail broadcasts test <id>` | envoie un vrai e-mail d'essai à `--to`, sinon à l'auteur de la clé |
| `hgdc mail broadcasts send <id>` | lance une campagne, tout de suite ou à `--at` (`--yes`) |
| `hgdc mail broadcasts cancel <id>` | annule une campagne programmée |
| `hgdc mail webhooks list` | liste les webhooks |
| `hgdc mail webhooks get <id>` | montre un webhook (du secret, les 4 derniers caractères) |
| `hgdc mail webhooks add` | crée un webhook et écrit son secret de signature, une seule fois (`--endpoint`, `--event` répétable, `--description`, `--form-id`) |
| `hgdc mail webhooks update <id>` | change un webhook (mêmes options, plus `--status enabled` ou `disabled`) |
| `hgdc mail webhooks remove <id>` | supprime un webhook (`--yes`) |
| `hgdc mail webhooks deliveries <id>` | liste les livraisons d'un webhook : état, essais, dernière réponse (`--limit`, `--after`) |
| `hgdc mail keys list` | liste les clés d'API d'E-mails ; « en usage » marque la tienne |
| `hgdc mail keys create` | crée une clé, rendue une fois sur stdout (`--access full\|send`, `--domain`, `--name`, `--expires`, `--read-org`, `--read-billing`) ; équipe HGDC |
| `hgdc mail keys revoke <id>` | révoque une clé, ses webhooks en pause (`--yes`) ; équipe HGDC |
| `hgdc mail settings retention` | règle la conservation des contenus et des réponses ; admins (`--body-days 7|30|90`, `--response-days 30|90|365|never`) |
| `hgdc mail settings quota-request` | demande à HGDC une limite du jour plus haute (`--requested`, `--reason`) |
| `hgdc mail admin suspend` | suspend les envois de l'organisation (`--reason`, `--yes`) ; équipe HGDC |
| `hgdc mail admin resume` | lève la suspension ; équipe HGDC |
| `hgdc mail admin resume-stream <flux>` | reprend un flux en pause, `transactional` ou `marketing` ; équipe HGDC |
| `hgdc mail admin approve` | valide l'organisation ; équipe HGDC |
| `hgdc mail admin decide-quota` | accorde (`--granted`) ou refuse (`--refuse --note`) la demande de hausse ouverte ; équipe HGDC |
| `hgdc status monitors list`   | liste les moniteurs et leur état (`--limit`, `--cursor`)                                   |
| `hgdc status monitors get <id>` | montre un moniteur : réglages, disponibilité, dernière erreur |
| `hgdc status monitors create` | crée un moniteur HTTP (`--url`…) ou heartbeat (`--period-seconds` ou `--cron`), ou depuis `--from-file` ; un heartbeat rend son adresse de ping une seule fois |
| `hgdc status monitors update <id>` | change un moniteur (mêmes options ; `--keyword ""`, `--external-id ""` les effacent, `--cron ""` revient à l'intervalle fixe) |
| `hgdc status monitors delete <id>` | supprime un moniteur (`--yes`) |
| `hgdc status monitors pause <id>` | met un moniteur en pause                                                             |
| `hgdc status monitors resume <id>` | reprend la surveillance d'un moniteur                                               |
| `hgdc status incidents list`  | liste les incidents (`--state open` ou `closed`, `--search` dans les titres, `--test real` ou `test`, `--limit`, `--cursor`) |
| `hgdc status incidents get <id>` | montre un incident ou une maintenance et ses mises à jour |
| `hgdc status incidents create` | déclare un incident (`--page-id`, `--title`, `--status`, `--body`, `--severity`, `--affected`, `--notify`, `--test`) |
| `hgdc status incidents update <id>` | publie une mise à jour (`--status`, `--body`, `--notify`…) |
| `hgdc status incidents resolve <id>` | clôt un incident (`--body`, `--notify`) |
| `hgdc status maintenances list` | liste les maintenances (`--state`, `--search`, `--test`, `--limit`, `--cursor`) |
| `hgdc status maintenances create` | annonce une maintenance (`--page-id`, `--title`, `--body`, `--starts-at`, `--ends-at`, `--notify`) |
| `hgdc status monitors checks <id>` | liste les contrôles d'un moniteur : résultat, sonde, latence, statut HTTP, erreur (`--result`, `--status-code`, `--since`, `--limit`, `--cursor`) |
| `hgdc status monitors outages <id>` | liste les pannes d'un moniteur : début, fin, cause, sondes (`--limit`, `--cursor`) |
| `hgdc status monitors project <id>` | relie un moniteur à un projet de l'Espace HGDC (`--project <id>` ou `--none`) |
| `hgdc status incidents rename <id>` | change le titre d'un incident (`--title`) |
| `hgdc status incidents edit-update <id> <update-id>` | corrige le texte d'une mise à jour publiée, sans e-mail (`--body`) |
| `hgdc status incidents take-over <id>` | prend en main un incident ouvert seul par Surveillance |
| `hgdc status incidents merge <id>` | fond l'incident `<id>` dans celui de `--into`, qui seul reste (`--yes`) |
| `hgdc status incidents delete <id>` | supprime un incident et sa chronologie (`--yes`) |
| `hgdc status pages list` | liste les pages de statut et leurs composants |
| `hgdc status pages get <id>` | montre une page : adresse, publication, domaine, affichage, e-mails aux abonnés |
| `hgdc status pages create` | crée une page, pas encore publiée, et écrit son identifiant (`--name`, `--slug`, `--core-project-id`) |
| `hgdc status pages update <id>` | change une page (`--name`, `--slug`, `--theme`, `--accent-color`, `--template statut=texte`…, ou `--from-file`) |
| `hgdc status pages publish <id>` | publie une page |
| `hgdc status pages test-email <id>` | t'envoie l'e-mail aux abonnés tel qu'il part, à l'adresse de ton compte (`--kind`, `--status`) |
| `hgdc status pages unpublish <id>` | retire une page du public (`--yes`) |
| `hgdc status pages delete <id>` | supprime une page, ses incidents et ses abonnés (`--yes`) |
| `hgdc status pages domain get <page>` | montre le domaine propre d'une page et ses enregistrements DNS |
| `hgdc status pages domain set <page> <nom>` | pose un domaine propre et écrit les enregistrements DNS à créer |
| `hgdc status pages domain verify <page>` | lance la vérification DNS ; code 0 si vérifié, 1 sinon (`--wait`, `--interval`, `--timeout`) |
| `hgdc status pages domain remove <page>` | retire le domaine propre (`--yes`) |
| `hgdc status components list <page>` | liste les composants d'une page, masqués compris |
| `hgdc status components add <page>` | ajoute un composant (`--name`, `--description`, `--group`, `--monitor-id` répétable) |
| `hgdc status components update <page> <composant>` | change un composant (mêmes options, plus `--hidden` ou `--visible`, `--move up` ou `down`) |
| `hgdc status components remove <page> <composant>` | retire un composant (`--yes`) |
| `hgdc status subscribers list <page>` | liste les abonnés : état, adresse e-mail, composants suivis (`--status`, `--search`, `--limit`, `--cursor`) |
| `hgdc status subscribers remove <page> <id>` | retire un abonné (`--yes`) |
| `hgdc status channels list` | liste les canaux d'alerte, cible masquée |
| `hgdc status channels add` | crée un canal (`--name`, `--kind`, `--target` ou `--target-stdin`, `--token-stdin` pour ntfy) ; un webhook écrit son secret, une seule fois |
| `hgdc status channels remove <id>` | supprime un canal (`--yes`) |
| `hgdc status channels test <id>` | envoie une vraie alerte de test et dit où elle part |
| `hgdc status channels deliveries <id>` | liste les alertes envoyées sur un canal (`--status`, `--limit`, `--cursor`) |
| `hgdc status channels reminder <id>` | règle les rappels pendant une panne qui dure (`--hours 0|1|2|3|6|12|24`) |
| `hgdc status channels resend <id>` | renvoie le lien de confirmation à un destinataire e-mail en attente |
| `hgdc status inbound list` | liste les alertes entrantes |
| `hgdc status inbound get <id>` | montre une alerte entrante, ses alertes ouvertes et ses derniers messages |
| `hgdc status inbound add` | crée une alerte entrante et écrit son adresse, et son secret avec `--signed`, une seule fois (`--name`, `--format generic` ou `glitchtip`, `--channel-id`, `--level`, `--min-duration-seconds`, `--quiet-seconds` pour glitchtip) |
| `hgdc status inbound update <id>` | change une alerte entrante (mêmes options, plus `--live`, `--pause`, `--resume`) |
| `hgdc status inbound rotate <id>` | change l'adresse (`--address`) ou le secret (`--secret new` ou `none`) et écrit les nouveaux, une seule fois (`--yes`) |
| `hgdc status inbound test <id>` | envoie un message d'essai à l'adresse d'une alerte en essai et écrit sa réponse (`--hook-url`) |
| `hgdc status inbound remove <id>` | supprime une alerte entrante et son historique (`--yes`) |
| `hgdc status keys list` | liste les clés d'API de Surveillance ; « en usage » marque la tienne |
| `hgdc status keys create` | crée une clé, rendue une fois sur stdout (`--access read\|write`, `--name`, `--expires`, `--read-org`, `--read-billing`) ; équipe HGDC |
| `hgdc status keys revoke <id>` | révoque une clé (`--yes`) ; équipe HGDC |
| `hgdc analytics sites list` | liste les sites de Statistiques : domaine, nom, moteur, dernière visite (`--limit`, `--cursor`) |
| `hgdc analytics sites get <site>` | montre un site : domaines, moteur, conservation, confidentialité, dates des visites |
| `hgdc analytics sites add <domaine>` | ajoute un site et écrit son identifiant (`--name`) |
| `hgdc analytics sites update <site>` | change un site (`--name`, `--alias` répétable ou `--clear-aliases`, `--retention-months 6`, `13` ou `25`, `--ignore-privacy-signals` ou `--respect-privacy-signals`, `--collect-page-titles` ou `--skip-page-titles`) |
| `hgdc analytics sites retry <site>` | relance la préparation d'un site en échec |
| `hgdc analytics sites snippet <site>` | écrit la balise à coller dans le `<head>` du site, seule sur stdout |
| `hgdc analytics sites remove <site>` | supprime un site et ses statistiques (hors terminal, `--confirm <domaine>` et `--yes`) |
| `hgdc analytics report <site>` | résume le tableau de bord : métriques, pages, sources, pays (`--period`, `--from` et `--to`, `--compare`, `--page`, `--source`, `--country`, `--device`, `--top`) |
| `hgdc analytics realtime <site>` | dit combien de visiteurs sont sur le site en ce moment (`--watch`, `--interval`) |
| `hgdc analytics export <site>` | exporte le tableau de bord en CSV, sur stdout ou dans un fichier (mêmes filtres que `report`, `-o`, `--force`) |
| `hgdc analytics keys list` | liste les clés d'API de Statistiques, leur accès et ce qu'elles lisent de l'organisation ; « en usage » marque la tienne |
| `hgdc analytics keys create` | crée une clé, rendue une fois sur stdout (`--access read\|write`, `--name`, `--expires`, `--read-org`, `--read-billing`) ; équipe HGDC |
| `hgdc analytics keys revoke <id>` | révoque une clé (`--yes`) ; équipe HGDC |
| `hgdc docs projects list` | liste les docs et leur dernière publication (`--limit`, `--cursor`) |
| `hgdc docs projects get <doc>` | montre une doc : adresse, dépôt, lien avec Déploiements, publication, mise en route |
| `hgdc docs projects create` | crée une doc et écrit son identifiant (`--name`, `--site-url`, `--repository`, `--core-project-id`) |
| `hgdc docs projects update <doc>` | change une doc (mêmes options, `--extra-origin` répétable ou `--clear-extra-origins` ; `--core-project-id ""` la sort de tout projet) |
| `hgdc docs projects remove <doc>` | supprime une doc, ses publications et ses retours (hors terminal, `--confirm <nom>` et `--yes`) |
| `hgdc docs sync <doc>` | relit le site et republie la doc, comme « Synchroniser » ; écrit l'identifiant de la publication (`--wait`, `--interval`, `--timeout`) |
| `hgdc docs publications <doc>` | liste les publications : date, origine, état, pages, message (`--limit`, `--cursor`) |
| `hgdc docs feedback <doc>` | liste les avis des lecteurs (`--limit`, `--cursor`), ou le tableau des retours avec `--summary` |
| `hgdc docs onboarding step <doc>` | coche une étape de la mise en route (`--step`, `--undone` pour la décocher) |
| `hgdc docs onboarding finish <doc>` | termine la mise en route (`--reopen` pour la rouvrir) |
| `hgdc docs keys list` | liste les clés d'API de Documentation, leur accès et ce qu'elles lisent de l'organisation ; « en usage » marque la tienne |
| `hgdc docs keys create` | crée une clé, rendue une fois sur stdout (`--access read\|sync\|write`, `--name`, `--expires`, `--read-org`, `--read-billing`) ; équipe HGDC |
| `hgdc docs keys revoke <id>` | révoque une clé (`--yes`) ; équipe HGDC |
| `hgdc org show` | montre l'organisation : nom, slug, IDE, nombre de membres et de projets (`--module`) |
| `hgdc org members` | liste les membres : nom, adresse e-mail, rôle (`--module`) |
| `hgdc org projects` | liste les projets de l'organisation et leurs modules (`--module`) |
| `hgdc org activity` | liste le journal de l'organisation (`--limit`, `--cursor`, `--module`) |
| `hgdc org create <nom>` | crée une organisation dont tu deviens propriétaire, adresse tirée du nom (`--ide`) ; `--org` dit d'où part l'appel ; équipe HGDC |
| `hgdc org update` | renomme l'organisation ou change son IDE (`--name`, `--ide`) ; équipe HGDC |
| `hgdc org members invite <email>` | invite une personne comme membre ou admin (`--role`) ; équipe HGDC |
| `hgdc org members cancel-invite <email>` | annule l'invitation en attente de cette adresse ; équipe HGDC |
| `hgdc org members role <email>` | change le rôle d'un membre (`--role member\|admin\|owner`) ; équipe HGDC |
| `hgdc org members remove <email>` | retire un membre (`--yes`) ; équipe HGDC |
| `hgdc org members transfer <email>` | transfère la propriété : la personne devient propriétaire, toi admin (`--yes`) ; équipe HGDC |
| `hgdc org projects create` | crée un projet et rend son identifiant (`--name`, `--kind hosted\|external`) ; équipe HGDC |
| `hgdc org projects update <id>` | renomme un projet ou remplace ses modules (`--name`, `--module` répétable) ; équipe HGDC |
| `hgdc org projects delete <id>` | retire un projet, les données des modules restent (`--yes`) ; équipe HGDC |
| `hgdc org branding set` | écrit le nom affiché et la couleur (`--display-name`, `--color`) ; équipe HGDC |
| `hgdc org branding remove-logo` | retire l'icône de l'organisation (`--yes`) ; équipe HGDC |
| `hgdc org allowlist add <email>` | ouvre l'inscription à une adresse ; `remove` la ferme ; équipe HGDC |
| `hgdc billing invoices list` | liste les factures publiées : numéro, état, montant, échéance (`--limit`, `--cursor`, `--module`) |
| `hgdc billing invoices get <id>` | montre une facture, ses lignes et ses acomptes (`--module`) |
| `hgdc billing invoices download <id>` | télécharge le PDF d'une facture (`-o`, `--force`, `--module`) |
| `hgdc billing contracts list` | liste les contrats et leur état de signature (`--limit`, `--cursor`, `--module`) |
| `hgdc billing contracts get <id>` | montre un contrat, ses empreintes et l'historique de la signature (`--module`) |
| `hgdc billing contracts download <id>` | télécharge l'original d'un contrat, ou sa copie signée avec `--signed` (`-o`, `--force`, `--module`) |
| `hgdc billing files list` | liste les fichiers de l'onglet Fichiers (`--limit`, `--cursor`, `--module`) |
| `hgdc billing files download <id>` | télécharge un fichier (`-o`, `--force`, `--module`) |
| `hgdc billing profile` | montre le profil de facturation : adresse, e-mail, contact, IDE (`--module`) |
| `hgdc billing schedules` | liste les abonnements : rythme, montant, état, prochaine facture (`--module`) |
| `hgdc billing invoices create` | crée un brouillon de facture (`--line`, `--deposit`, `--due`, `--note`, `--subject`, `--reference`, `--period`, `--from-file`) ; équipe HGDC |
| `hgdc billing invoices update <id>` | remplace un brouillon entier (mêmes options) ; équipe HGDC |
| `hgdc billing invoices delete <id>` | supprime un brouillon (`--yes`) ; équipe HGDC |
| `hgdc billing invoices publish <id>` | publie un brouillon : numéro légal, PDF, envoi au client (`--yes`) ; équipe HGDC |
| `hgdc billing invoices render <id>` | refait le PDF d'une facture publiée qui n'en a pas ; équipe HGDC |
| `hgdc billing invoices paid <id>` | marque une facture payée ; `unpaid` annule le paiement ; équipe HGDC |
| `hgdc billing invoices cancel <id>` | annule une facture publiée, son numéro reste pris (`--yes`) ; équipe HGDC |
| `hgdc billing contracts request <id>` | demande la signature d'un contrat à un admin du client (`--signer`) ; équipe HGDC |
| `hgdc billing contracts cancel <id>` | annule un contrat pas encore signé (`--yes`) ; équipe HGDC |
| `hgdc billing schedules create` | crée un abonnement (`--cadence`, `--due-days`, `--line`, `--day`, `--start`, `--end`, `--no-email`, `--from-file`) ; équipe HGDC |
| `hgdc billing schedules update <id>` | remplace le modèle d'un abonnement pour les périodes à venir ; équipe HGDC |
| `hgdc billing schedules enable <id>` | reprend un abonnement ; `disable` le met en pause ; équipe HGDC |
| `hgdc billing schedules delete <id>` | supprime un abonnement, les factures émises restent (`--yes`) ; équipe HGDC |
| `hgdc billing schedules issue <id>` | émet et publie maintenant la facture de la période en cours (`--yes`) ; équipe HGDC |
| `hgdc billing profile set` | écrit le profil de facturation entier (`--name`, `--street`, `--number`, `--postal-code`, `--locality`, `--email`, `--contact`, `--uid`) ; équipe HGDC |
| `hgdc billing files delete <id>` | supprime un fichier de l'onglet Fichiers (`--yes`) ; équipe HGDC |
| `hgdc tickets projects list` | liste les projets suivis : slug, clé, nom, groupe, état, tickets ouverts ; équipe HGDC |
| `hgdc tickets projects get <projet>` | montre un projet suivi : client, taux horaire, liens ; équipe HGDC |
| `hgdc tickets projects create` | crée un projet suivi et écrit son slug (`--name`, `--key`, `--group`, `--hue`, `--description`, `--folder`, `--rate`, `--client`, `--link`) ; équipe HGDC |
| `hgdc tickets projects update <projet>` | change un projet suivi (les options de `create`, `--state`) ; équipe HGDC |
| `hgdc tickets list <projet>` | liste les tickets d'un projet suivi (`--status`, `--type`, `--assignee`) ; équipe HGDC |
| `hgdc tickets get <ticket>` | montre un ticket : étapes, détail, compte rendu ; équipe HGDC |
| `hgdc tickets create <projet>` | crée un ticket et écrit sa clé (`--title`, `--detail`, `--type`, `--status`, `--priority`, `--due`, `--assignee`, `--version`, `--link`, `--parent`, `--step`, `--number`) ; équipe HGDC |
| `hgdc tickets update <ticket>` | change un ticket (les options de `create`, `--report`, `--step`, `--done-step`) ; équipe HGDC |
| `hgdc tickets done <ticket>` | clôt un ticket : état fait et compte rendu (`--report`) ; équipe HGDC |
| `hgdc tickets delete <ticket>` | supprime un ticket (`--yes`) ; équipe HGDC |
| `hgdc tickets time list <projet>` | liste les heures d'un projet suivi, le total sur stderr ; équipe HGDC |
| `hgdc tickets time log <projet>` | saisit du temps et écrit l'identifiant de la saisie (`--minutes` ou `--duration`, `--date`, `--ticket`, `--note`, `--no-billable`) ; équipe HGDC |
| `hgdc tickets time delete <id>` | supprime une saisie de temps (`--yes`) ; équipe HGDC |
| `hgdc tickets sheet get <projet>` | montre la fiche d'un projet suivi en Markdown ; équipe HGDC |
| `hgdc tickets sheet update <projet>` | écrit la fiche (`--pitch`, `--start`, `--work`, `--effort`, `--result`, `--advice`, `--angles`, `--published`, `--where`, `--year`, `--citable`, `--not-citable`, `--from-file`) ; équipe HGDC |
| `hgdc contacts list` | liste les contacts (`--status`, `--tag`, `--project`, `--due`) ; équipe HGDC |
| `hgdc contacts create` | ajoute un contact et écrit son identifiant (`--name`, `--company`, `--email`, `--phone`, `--status`, `--form`, `--project`, `--tag`, `--last-contact`, `--next`, `--follow-up`, `--note`) ; équipe HGDC |
| `hgdc contacts update <id>` | change un contact (les options de `create`) ; équipe HGDC |
| `hgdc contacts delete <id>` | supprime un contact (`--yes`) ; équipe HGDC |
| `hgdc ledger accounts` | liste le plan comptable ; équipe HGDC |
| `hgdc ledger years list` | liste les exercices : dates, état, nombre de pièces ; équipe HGDC |
| `hgdc ledger years open <exercice>` | ouvre un exercice et y reporte les soldes du précédent s'il est clos (`--start`, `--end`) ; équipe HGDC |
| `hgdc ledger years close <exercice>` | clôt un exercice : amortissements, chaîne figée, soldes reportés (`--yes`) ; équipe HGDC |
| `hgdc ledger entries <exercice>` | le journal, pièce par pièce ; équipe HGDC |
| `hgdc ledger post` | inscrit une écriture (`--date`, `--debit`, `--credit`, `--amount` en francs, `--label`) ; équipe HGDC |
| `hgdc ledger reverse <exercice> <pièce>` | extourne une pièce (`--date`) ; équipe HGDC |
| `hgdc ledger statements <exercice>` | recettes et dépenses, fortune, apports et prélèvements privés, contrôle de la chaîne ; équipe HGDC |
| `hgdc ledger import <fichier>` | importe un relevé camt.053, MT940 ou CSV d'une carte UBS (`--source 1020` ou `2850`) ; équipe HGDC |
| `hgdc ledger movements` | liste les mouvements et ce qui est proposé pour eux (`--status pending`, `booked`, `ignored`) ; équipe HGDC |
| `hgdc ledger book <mouvement>` | inscrit un mouvement (`--account`, `--private` en %, `--invoice` : la facture passe à payée) ; équipe HGDC |
| `hgdc ledger auto` | inscrit les mouvements qu'une règle ou une facture classe sans doute ; équipe HGDC |
| `hgdc ledger ignore <mouvement>`, `restore` | laisse un mouvement de côté, ou le remet à trier ; équipe HGDC |
| `hgdc ledger rules list`, `add`, `remove` | règles de tri (`--pattern`, `--account`, `--private`) ; équipe HGDC |
| `hgdc ledger assets add` | inscrit un bien au registre des amortissements (`--account`, `--label`, `--cost`, `--date`) ; équipe HGDC |
| `hgdc ledger receipts list <exercice>` | les justificatifs de chaque pièce (`--missing` : les pièces sans PDF) ; équipe HGDC |
| `hgdc ledger receipts attach <exercice> <pièce> <fichier>` | joint un PDF à une pièce d'un exercice ouvert (10 Mo au plus) ; équipe HGDC |
| `hgdc ledger receipts download <id>`, `remove <id>` | télécharge un justificatif (`-o`), ou le retire d'un exercice ouvert (`--yes`) ; équipe HGDC |
| `hgdc mcp`                    | serveur MCP en stdio pour un agent (voir [Pour un agent](#pour-un-agent-mcp))               |

Toutes acceptent `--help`, `--json` et `--debug`. `hgdc --help` liste les commandes ; `hgdc --help --json` décrit
tout ce que la CLI accepte (commandes, options, codes de sortie) pour un programme ou un agent.

Les messages et le journal vont sur stderr. Sur stdout : en texte, la donnée utile seule (l'adresse du déploiement) ;
en `--json`, un seul objet, `{"ok": true, …}` ou `{"ok": false, "error": {"code", "message", "remedy", "exit"}}`.
Dans GitHub Actions, stdout porte aussi les lignes `::add-mask::` qui masquent la clé dans le journal. Couleurs
seulement dans un terminal, et jamais avec `NO_COLOR`. Aucune question n'est posée hors d'un terminal.

`--debug` (ou `HGDC_DEBUG=1`, qui vaut aussi pour les outils de `hgdc mcp`) écrit sur stderr une ligne par appel
HTTP : méthode, chemin, statut (ou `réseau`, `délai`), durée et numéro de reprise, par exemple
`[debug] POST /api/v1/mail/emails 200 84 ms, reprise 1`. Jamais l'hôte, la requête, un en-tête, une clé, un cookie
ni un corps.

`projects`, `deployments`, `domains`, `logs`, `env` et `keys` appellent l'API de Déploiements (`/api/v1/host/…`), avec la clé de
`HGDC_TOKEN` et le projet de `--project`, de `HGDC_PROJECT` ou du lien (voir
[Lier un dossier à un projet](#lier-un-dossier-à-un-projet)). Une clé de dépôt (celle que l'Espace HGDC pose dans
GitHub) ne voit que son projet, et ne pose ni ne retire de variable et ne change pas la production : il faut une clé
d'organisation avec la portée voulue (`host:env_write`, `host:deploy`). `deployments promote`, `deployments rollback`
et `env remove` demandent une confirmation dans un terminal et `--yes` ailleurs. La valeur d'`env set` arrive sur
l'entrée standard ou dans un fichier, jamais en option, sans le saut de ligne final ; aucune commande ne l'écrit.
Variable sensible (`--sensitive`) : jamais relue, ni en développement. Un nom déjà posé sur l'un des environnements
est remplacé. En `--json`, `logs` écrit une ligne NDJSON par ligne du journal, puis l'état final ; il sort en 1 si le
déploiement a échoué.

`deployments get` lit le déploiement par `GET …/deployments/{id}`. Cette route ne rend ni la branche, ni le commit, ni
la production : la CLI les cherche dans la liste des déploiements, cinq pages de 100 au plus, et dit quand elle ne les
trouve pas. Avec `--wait`, elle relit l'état toutes les `--interval` secondes (5 par défaut) jusqu'à prêt ou en échec,
`--timeout` secondes au plus (900 par défaut). Elle sort alors en 1 si le déploiement a échoué, a été annulé, ou si
l'attente a dépassé le délai (`wait_timeout` en `--json`). L'identifiant seul est accepté, pas une adresse : l'API ne
cherche pas un déploiement par son adresse.

```sh
doppler secrets get API_KEY --plain | hgdc env set API_KEY --project mon-site --target production --sensitive
hgdc deployments rollback --project mon-site --yes
hgdc deployments get dpl_123 --wait --json
```

### Quelle clé pour quel geste

Domaines, projets, suppression d'un déploiement et clés demandent une clé d'accès complet : dans `hgdc login`,
choisis « Accès complet ». La clé d'un dépôt et une clé « Déployer » reçoivent 403 (code 3), et le remède le dit.
`deployments cancel` et `redeploy` passent avec une clé « Déployer », pas avec celle d'un dépôt. La clé d'un dépôt lit
quand même les domaines, les versions de retour arrière et le journal des variables de son projet.

Côté E-mails, une clé d'envoi ne fait qu'envoyer et relire ses e-mails. Domaines d'envoi, import et champs des
contacts, suppression d'une liste, brouillons, essai d'une campagne, livraisons d'un webhook, compte et clés demandent
une clé d'E-mails d'accès complet ; une clé d'envoi reçoit 403 (code 3), et le remède le dit.

Côté Surveillance, une clé « Lecture » lit les moniteurs, les incidents, les pages, les composants, les canaux, les
alertes entrantes, les contrôles et les pannes. Toute écriture demande une clé « Écriture », et aussi trois lectures :
le domaine propre d'une page (sa réponse porte la valeur du TXT de preuve), ses abonnés (des adresses e-mail) et les
clés. Une clé « Lecture » reçoit 403 (code 3), et le remède le dit.

Côté Statistiques, une clé « Lecture » lit les sites, le tableau de bord, le temps réel et l'export. Ajouter, régler,
relancer et supprimer un site demandent « Lecture et écriture ». Côté Documentation, « Lecture » lit les docs, les
publications et les retours ; « Synchroniser » lance `docs sync` et coche la mise en route ; créer, régler et supprimer
une doc demandent « Lecture et écriture », comme `analytics keys list` et `docs keys list`. Une clé trop courte reçoit
403 (code 3), et le remède le dit.

`org` et `billing` lisent avec la clé de n'importe quel module, si elle a l'accès complet de son module et la case
cochée à sa création : « Lire l'organisation » pour `org`, « Lire la facturation » pour `billing` (voir
[Se connecter](#se-connecter)). Avec plusieurs clés, la CLI demande d'abord à `GET /api/v1/whoami` ce que chacune lit
(un appel par clé, une fois par commande) et met devant celles qui portent la case. Puis elle les essaie dans cet ordre,
sinon dans l'ordre Déploiements, E-mails, Surveillance, Statistiques, Documentation, et passe à la suivante sur un
refus 403. Une clé que `whoami` n'a pas pu vérifier garde sa place. Pour chaque module : sa variable (`HGDC_TOKEN` pour Déploiements), sinon la clé de `hgdc login` si elle
est de ce module. `--module <module>` n'essaie que la clé de ce module, sans appel à `whoami`. Si toutes refusent, la commande sort en 3 et
dit quelle case cocher. Un 401 (clé échue ou révoquée) arrête tout de suite : c'est la clé qu'il faut corriger. Avec
`--debug`, une ligne dit le module de chaque clé essayée, jamais la clé.

`projects create` écrit le slug du nouveau projet sur stdout, et rappelle sur stderr `hgdc link --project <slug>`
pour déployer depuis le dossier. Le slug, l'API le tire du nom : la CLI ne le choisit pas. `--framework` est
obligatoire ; Node vaut 24.x sans `--node-version`. `projects update` n'envoie que les options données ; un texte vide
(`--build-command ""`) rend la commande du framework. `projects delete` supprime aussi les déploiements, les domaines,
les variables et les clés de dépôt du projet. Dans un terminal, tu recopies le slug ; hors terminal, il faut `--yes` et
`--confirm <slug>`. Le serveur compare ce slug à celui du projet et refuse s'il diffère (code 5).

`deployments rollback`, dans un terminal et sans `--to` ni `--yes`, lit les versions de retour possibles. S'il y en a
plus d'une hors de la production en ligne, il les numérote et demande laquelle ; Entrée garde la précédente. Hors
terminal, rien ne change. `deployments redeploy` relance la même branche dans GitHub Actions si le projet a un dépôt
(il n'y a alors pas encore de déploiement à suivre : la CLI le dit et sort en 0), sinon il republie les mêmes
fichiers et écrit l'adresse du nouveau déploiement. Son `--wait` suit le nouveau déploiement comme `deployments get
--wait`.

`keys revoke` refuse la clé que la commande utilise : la voie normale est `hgdc logout`, qui la révoque et la
retire du poste. Avec `--yes`, la CLI la révoque quand même. La CLI reconnaît cette clé à son aperçu (préfixe et quatre
derniers caractères), seule partie de la clé que l'API rend. Aucune commande ne crée de clé : la console, ou `hgdc
login`.

### Brancher un nom de domaine

```sh
hgdc domains add exemple.ch --www --project mon-site
```

La CLI écrit les enregistrements à créer chez ton fournisseur DNS, un par ligne, avec leur état :

```text
ÉTAT        TYPE   NOM                    VALEUR ATTENDUE
absent      TXT    _agenthost.exemple.ch  …
absent      A      exemple.ch             62.83.79.79
facultatif  AAAA   exemple.ch             …
absent      CNAME  www.exemple.ch         edge.host.hgdc.ch
```

L'état vaut `ok` (posé), `faux` (le nom pointe ailleurs : la ligne « À retirer » donne l'ancienne valeur), `absent`
ou `facultatif` (un AAAA quand le A suffit déjà). Les valeurs viennent de l'API : recopie celles de ta sortie, pas
celles de cet exemple. Une fois les enregistrements créés :

```sh
hgdc domains check exemple.ch --wait
```

`check` relance la vérification DNS et TLS tout de suite et sort en 0 si le domaine est vérifié, en 1 sinon : il se
glisse dans un script. Avec `--wait`, il relance la vérification toutes les `--interval` secondes (15 par défaut)
jusqu'à « verified », `--timeout` secondes au plus (600 par défaut), puis sort en 1 (`wait_timeout`). L'API limite les
vérifications à 20 par minute pour l'organisation. `domains add … --wait` fait la même attente juste après l'ajout,
pour chaque domaine ajouté.

`--www` ajoute aussi `www.` en redirection permanente vers le domaine racine. `--redirect-to <domaine>` (avec
`--status 301`, `302`, `307` ou `308`, 308 par défaut) redirige vers un autre domaine du même projet, et `--branch <b>`
sert la dernière version d'une branche. `domains set` change cette cible ensuite ; `--site` revient à la production.
`domains remove` demande confirmation : le site ne répond plus sur ce nom.

### Vérifier un domaine d'envoi

```sh
hgdc mail domains add envoi.exemple.ch
```

La CLI écrit les enregistrements à créer chez ton fournisseur DNS, un par ligne : rôle, type, nom, valeur, priorité
(pour le MX seulement), requis ou facultatif, état.

```text
RÔLE       TYPE   NOM                             VALEUR                   PRIORITÉ  REQUIS      ÉTAT
propriété  TXT    _amazonses.envoi.exemple.ch     …                                  requis      en attente
DKIM       CNAME  k1._domainkey.envoi.exemple.ch  k1.dkim.amazonses.com              requis      en attente
MX         MX     bounce.envoi.exemple.ch         feedback-smtp.…          10        requis      en attente
DMARC      TXT    _dmarc.envoi.exemple.ch         v=DMARC1; p=none;                  facultatif  en attente
```

Recopie les valeurs de ta sortie, pas celles de cet exemple. Une fois les enregistrements créés :

```sh
hgdc mail domains verify envoi.exemple.ch --wait
```

`verify` vérifie les enregistrements tout de suite et sort en 0 si le domaine est vérifié, en 1 sinon. Avec `--wait`,
il relance la vérification toutes les `--interval` secondes (10 par défaut : le serveur ne revérifie pas un domaine
contrôlé il y a moins de 5 s, il rend alors le dernier état) jusqu'à « verified », `--timeout` secondes au plus (600
par défaut), puis sort en 1 (`wait_timeout`). L'état `failed` (la préparation du domaine a échoué, voir `Erreur`)
arrête l'attente, code 1. `mail domains get` relit l'état sans relancer de contrôle. `mail domains remove` demande
confirmation : plus aucun e-mail ne part de ce domaine. La pose automatique chez Cloudflare reste dans l'application.

### Mettre une page de statut sur ton domaine

```sh
hgdc status pages domain set <page> status.exemple.ch
```

La CLI écrit les enregistrements à créer chez ton fournisseur DNS, un par ligne : rôle, type, nom relatif à la zone
(celui que la plupart des fournisseurs demandent), nom complet, valeur, état.

```text
RÔLE      TYPE   NOM                  NOM COMPLET                     VALEUR                    ÉTAT
preuve    TXT    _hgdc-status.status  _hgdc-status.status.exemple.ch  hgdc-status-verify=…      en attente
pointage  CNAME  status               status.exemple.ch               …
```

La preuve TXT montre que le domaine est à toi ; le CNAME l'envoie vers la page. Recopie les valeurs de ta sortie, pas
celles de cet exemple. Une fois les enregistrements créés :

```sh
hgdc status pages domain verify <page> --wait
```

`verify` lance une vérification, puis relit l'état du domaine et de chaque enregistrement. Il sort en 0 si le domaine
est vérifié, en 1 sinon. Le contrôle tourne en tâche de fond et l'API limite les vérifications d'une page : la CLI en
lance une seule, puis, avec `--wait`, relit l'état toutes les `--interval` secondes (15 par défaut) jusqu'à
« verified », `--timeout` secondes au plus (600 par défaut), puis sort en 1 (`wait_timeout`). Un domaine en erreur
peut encore passer une fois le DNS corrigé : l'attente continue. `status pages domain get` relit l'état sans relancer de
contrôle. `status pages domain remove` demande confirmation : la page ne répond plus que sur son adresse
`status.hgdc.ch`. Une page n'a qu'un domaine : pour en changer, retire l'ancien d'abord.

### Importer des contacts

```sh
hgdc mail contacts import contacts.csv --list <liste> --dry-run
hgdc mail contacts import contacts.csv --list <liste>
```

Le CSV a une ligne d'en-tête. Les colonnes `email`, `first_name` et `last_name` vont dans les champs du contact ; toute
autre colonne devient une propriété (`entreprise`, `ville`), utilisable ensuite en variable (`hgdc mail contacts
fields`). Une cellule vide n'envoie rien. Le lecteur suit la RFC 4180 : guillemets autour d'un champ qui contient une
virgule ou un saut de ligne, `""` pour un guillemet, fins de ligne CRLF ou LF, BOM d'Excel accepté. Un en-tête sans
virgule mais avec des points-virgules (export d'Excel en Suisse) prend le point-virgule comme séparateur. Un fichier
`.json` (ou qui commence par `[`) porte un tableau de contacts au format de l'API :
`[{"email": "anne@exemple.ch", "first_name": "Anne", "properties": {"ville": "Morges"}}]`.

Avant tout envoi, la CLI vérifie l'adresse de chaque contact. S'il y en a d'illisibles, elle les liste avec leur numéro
et leur ligne dans le fichier, n'envoie rien et sort en 2 ; `--skip-invalid` les laisse de côté. `--dry-run` lit et
vérifie le fichier, compte les lots, et n'appelle pas l'API (code 1 si l'import refuserait le fichier). `--list <id>`
ajoute chaque contact importé à une liste : l'API n'en accepte qu'une par import.

La CLI envoie des lots de 500 contacts, l'un après l'autre, montre l'avancement sur stderr dans un terminal, et
additionne les compteurs : importés (nouveaux ou complétés), dont nouveaux, ignorés par le serveur. Un contact déjà
connu est complété, pas doublé. Au premier lot refusé, elle s'arrête : le lot refusé n'a rien écrit, et le remède dit
combien de contacts sont passés et la commande de reprise, par exemple `--from-row 501` (le numéro du contact, 1 pour
le premier après l'en-tête).

`mail` appelle l'API unique d'E-mails (`/api/v1/mail/…`), `status` l'API par clé de Surveillance
(`/api/v1/status/…`). Avec `--json`, la CLI rend l'objet de l'API tel quel, précédé de `"ok": true`. En texte, `mail send`
écrit l'identifiant de l'e-mail sur stdout, une liste écrit une ligne par élément, et l'option de la page suivante va
sur stderr. `mail send` envoie toujours une clé d'idempotence : celle de `--idempotency-key`, sinon une clé tirée pour
cet envoi. Il réessaie donc aussi après une panne réseau ou une erreur 5xx, et l'API n'envoie jamais deux fois. Donne
ta propre clé pour qu'un second lancement de la commande, lui aussi, n'envoie rien. Avec `--template`, le modèle donne le
contenu, et son expéditeur et son objet servent sans `--from` ni `--subject` ; `--text` et `--html` sont alors refusés
(code 2). `--attach` lit le fichier et l'envoie en base64 sous son nom ; le serveur en déduit le type. Au-delà de 100
fichiers ou de 40 Mo une fois encodés, la CLI refuse avant l'envoi (code 2). `mail send --batch` fait de même
pour un lot : le fichier porte la liste des e-mails (ou le corps `{"emails": […]}` tel quel), et la CLI écrit un
identifiant par ligne.

Une création écrit l'identifiant de ce qu'elle a créé sur stdout ; une mise à jour, une annulation ou une suppression
écrit une phrase sur stderr. Une option correspond à un champ de l'API (`--first-name` pour `first_name`) ; un champ
absent n'est pas envoyé, donc ne change pas. Un texte vide efface un champ facultatif (`status pages update <id>
--support-url ""`, `status monitors update <id> --keyword ""`). `--after` et `--before` d'une liste d'E-mails ne se
combinent pas (code 2). Certaines valeurs ne sont rendues qu'une fois par l'API, à la création ou à la rotation : le secret
de signature d'un webhook (`mail webhooks add`, `status channels add --kind webhook`), l'adresse de ping d'un heartbeat
(`status monitors create`), l'adresse et le secret d'une alerte entrante (`status inbound add`, `status inbound
rotate`). La CLI les écrit alors sur stdout, une par ligne, avec un avertissement sur stderr, et dans `--json`. Elles
n'entrent jamais dans `--debug`. `status monitors create`, `status monitors update` et `status pages update` acceptent
tout le corps par `--from-file` ; les options données en plus le complètent. Un corps refusé sort en 5, avec le message
du serveur champ par champ sur stderr.

La cible d'un canal Slack, Teams ou ntfy vaut un mot de passe : `status channels add --target-stdin` la lit sur
l'entrée standard, pour qu'elle reste hors de l'historique du shell, et `--token-stdin` fait de même pour le jeton d'un
sujet ntfy. La CLI ne répète jamais la cible ; `status channels list` la rend masquée par l'API. `status channels test`
envoie une vraie alerte et dit sur quel canal elle part. Les adresses e-mail des abonnés ne sortent que dans la sortie
de `status subscribers list`, jamais dans `--debug`.

```sh
doppler secrets get SLACK_WEBHOOK --plain | hgdc status channels add --name Slack --kind slack --target-stdin
hgdc status inbound add --name Grafana --signed
hgdc status incidents merge <doublon> --into <incident> --yes
```

Une alerte entrante naît en essai : elle reçoit les messages sans ouvrir de panne, jusqu'à `status inbound update <id>
--live`. Seul le format générique est accepté (signature Standard Webhooks facultative, secret `whsec_…`). `status
incidents merge <id> --into <autre>` fond `<id>` dans `<autre>`, qui seul reste. `status incidents get` montre
l'identifiant de chaque mise à jour, celui que demande `status incidents edit-update`.

`mail broadcasts update` n'envoie que les options données, comme `create` mais sans `--template-id` (l'API ne
reprend pas un modèle dans un brouillon existant) ; seul un brouillon se change ou se supprime. `mail broadcasts test`
envoie un vrai e-mail, compté dans le quota du jour : à l'adresse de `--to` (une seule), sinon à l'adresse du compte de
l'auteur de la clé. La CLI dit à qui il est parti. `mail account` résume le quota et les envois du jour, les pauses et
la validation de l'organisation ; `--json` rend l'objet de l'API.

Suppressions (`mail contacts remove`, `mail lists remove`, `mail broadcasts remove`, `mail domains remove`,
`mail webhooks remove`, `status monitors delete`, `status pages delete`, `status pages domain remove`,
`status components remove`, `status subscribers remove`, `status channels remove`, `status inbound remove`,
`status incidents delete`, `mail templates remove`, `mail assets remove`), gestes qui coupent une adresse ou un réglage en service (`status pages unpublish`,
`status inbound rotate`, `projects git disconnect`, `projects git detach`, `mail admin suspend`), fusion d'incidents (`status incidents merge`) et lancement d'une campagne
(`mail broadcasts send`, qui écrit à chaque contact de sa liste) demandent une confirmation dans un terminal et `--yes`
ailleurs. Avant de lancer une campagne, la CLI relit son objet et sa liste, et les montre dans la question ; avant de
retirer une page du public ou de la supprimer, son nom et son adresse ; avant de retirer un domaine propre, son nom. Un
incident ou une maintenance ne prévient les abonnés de la page que si `--notify` est donné : la CLI demande alors
confirmation, ou `--yes`. Une création ou une suppression n'est rejouée qu'après un 429 : rejouée après une panne, elle
risquerait de se faire deux fois.

`hgdc --help` groupe les commandes par famille ; `hgdc mail --help` ou `hgdc mail contacts --help` liste
celles d'une famille.

`whoami` éprouve chaque clé trouvée (variables et fichier de `hgdc login`) par `GET /api/v1/whoami`, qui répond
pour la clé qui appelle et elle seule. Un bloc par clé : le module, la clé masquée et d'où elle vient, puis
l'organisation, le nom et l'aperçu de la clé, son accès en mots, « Lit l'organisation : oui/non », « Lit la
facturation : oui/non », le projet pour une clé de dépôt et l'échéance, signalée quand elle tombe dans moins de
14 jours. Une clé refusée (inconnue, révoquée ou échue) est dite refusée, et `whoami` sort avec le code 3. Si l'API ne
répond pas, il écrit ce que le poste sait (module, clé masquée, source) et dit que la clé n'a pas pu être vérifiée.
`--json` rend la liste `keys` : pour chaque clé, `module`, `key`, `source`, `status` (`valid`, `invalid` ou
`unchecked`) et `whoami`, la réponse de l'API telle quelle.

`analytics`, `docs`, `org` et `billing` appellent `/api/v1/analytics/…`, `/api/v1/docs/…` et `/api/v1/org/…`.
Statistiques et Documentation répondent en snake_case, comme Surveillance. Le tableau de bord (`analytics report
--json`) et la facturation gardent les formes de la console : camelCase, montants en centimes, dates en millisecondes.
En texte, la CLI écrit les montants en francs (`1'000.00 CHF`), les nombres avec l'apostrophe des milliers (`1'250`) et
toutes les dates à l'heure de Zurich (`2026-11-30 10:00`), quel que soit le module. En `--json`, les dates sont celles
de l'API, telles quelles (ISO 8601 en UTC ou millisecondes).

`analytics sites remove` et `docs projects remove` suivent `projects delete` : dans un terminal, tu recopies le domaine
du site ou le nom de la doc ; hors terminal, il faut `--yes` et `--confirm`. Le serveur compare et refuse s'ils
diffèrent (code 5). `analytics sites snippet` n'écrit que la balise sur stdout, prête à coller.

`analytics realtime --watch` relit le nombre de visiteurs toutes les `--interval` secondes, 15 au moins (la limite du
serveur est de 240 lectures par minute et par site), jusqu'à Ctrl+C. Il ne sert que dans un terminal, sans `--json`.

`docs sync` lance la relecture et écrit l'identifiant de la publication. Une relecture déjà en cours répond 429 : la
CLI le dit tout de suite (code 6), sans réessayer. Avec `--wait`, elle relit la publication toutes les `--interval`
secondes (5 par défaut) jusqu'à « publiée » ou « en échec », `--timeout` secondes au plus (600 par défaut). Elle sort en
1 si la publication échoue (avec son message) ou si l'attente dépasse le délai.

Les adresses e-mail des membres ne sortent que dans la sortie de `org members` et de `org activity`, jamais dans
`--debug`.

Téléchargements (`analytics export`, `billing invoices download`, `billing contracts download`, `billing files
download`) : les octets de l'API, tels quels. `analytics export` écrit sur stdout par défaut ; les autres écrivent un
fichier dans le dossier courant, sous le nom que donne l'API (le numéro de la facture, le titre du contrat, le nom du
fichier déposé), sans dossier, et écrivent son chemin sur stdout. `billing contracts download` prend l'original ;
`--signed` prend la copie signée, qui n'existe qu'une fois le contrat signé (avant : « pas encore signé », code 4). `-o <fichier>` choisit le fichier, `-o -` stdout. La CLI ne remplace jamais un fichier existant sans
`--force`, n'écrit pas un fichier binaire dans un terminal, et refuse stdout avec `--json` (code 2, avant tout appel).

### Lire les statistiques d'un site

```sh
hgdc analytics sites list
hgdc analytics report site_123 --period 7j --compare
hgdc analytics export site_123 --period 12m -o annee.csv
```

`report` écrit l'en-tête du site et de la période, puis le résumé et, avec `--compare`, la période précédente et
l'écart. Suivent les cinq premières pages, sources et pays (`--top` pour en voir plus) :

```text
Boulangerie (boulangerie.ch) : 7 derniers jours, du 2026-11-24 au 2026-11-30

                        Période     Précédente  Écart
Visiteurs               1'250       1'000       +25 %
Visites                 1'500       1'500       =
Pages vues              4'321       3'980       +9 %
Rebond                  42.0 %      50.0 %      -16 %
Durée de visite         1 min 05 s  1 min 00 s  +8 %
Visiteurs en ce moment  3

Pages  Visiteurs  Part
/      800        64.0 %
```

Les périodes sont celles de la console : `aujourdhui`, `hier`, `7j`, `30j` (par défaut), `mois`, `mois-dernier`,
`12m`, ou `--from` et `--to` (AAAA-MM-JJ). `--page`, `--source`, `--country` et `--device` filtrent comme les filtres
de la console. `--json` rend le tableau de bord de l'API tel quel, graphique compris.

### Télécharger une facture

À la connexion, coche « Lire la facturation » (voir [Se connecter](#se-connecter)).

```sh
hgdc billing invoices list
hgdc billing invoices download inv_123
hgdc billing invoices download inv_123 -o facture-decembre.pdf --force
```

La liste donne le numéro, l'état, le montant et l'échéance. `download` écrit `hgdc-2026-001.pdf` (le nom donné par
l'API) dans le dossier courant, et son chemin sur stdout. Un brouillon n'existe pas pour une clé (code 4). Un PDF
encore en préparation répond aussi 404 (code 4), avec ce motif : réessaie dans un moment.

### Écrire la facturation (équipe HGDC)

Les écritures de `billing` sont réservées à l'équipe HGDC : seulement par le jeton personnel d'un compte de l'équipe
(`hgdc login`, sans `--module`), et la personne doit être admin de l'organisation visée. Une clé de module, même
d'accès complet avec « Lire la facturation », reçoit 403 : la CLI n'appelle rien sans jeton personnel (code 3), et le
remède le dit. Le serveur revérifie l'équipe à chaque geste.

```sh
hgdc billing profile set --org kfisa --name "KFI SA" --street "Rue du Lac" --number 1   --postal-code 1000 --locality Lausanne --email compta@kfi.ch
hgdc billing invoices create --org kfisa --line "Site web;1;1500" --line "Hébergement;12;49" --due 2026-12-31
hgdc billing invoices publish inv_123 --org kfisa --yes
hgdc billing invoices paid inv_123 --org kfisa
hgdc billing schedules create --org kfisa --cadence 1 --due-days 30 --line "Hébergement;1;49"
```

Une ligne s'écrit « libellé;quantité;prix unitaire en CHF » ; le détail et l'unité d'une ligne passent par
`--from-file`, un fichier JSON aux champs de la console (`lines`, `deposits`, `dueAt` en millisecondes, montants en
centimes). `create` et `update` envoient le brouillon entier, pas un changement : un champ absent s'efface. Publier une
facture ou émettre celle d'un abonnement prend le prochain numéro légal : sans retour, donc `--yes` hors terminal,
comme supprimer et annuler. Restent à la console : déposer un fichier ou un contrat, et la signature elle-même, qui
appartient à un admin du client.

### Gérer l'organisation (équipe HGDC)

Les écritures de `org` suivent la même règle que celles de `billing` : seulement le jeton personnel d'un compte de
l'équipe HGDC, admin de l'organisation visée (`--org`). Les règles de rôle sont celles de la console : il faut être
propriétaire pour toucher une personne propriétaire, nommer une personne propriétaire ou transférer la propriété, et
personne ne change son propre rôle. Une personne se désigne par son adresse e-mail (`hgdc org members`) ; une
adresse d'une autre organisation répond 404 (code 4). La reconnexion récente que la console demande pour ces gestes est
celle de `hgdc login`, au moment de valider le jeton.

```sh
hgdc org members invite ada@exemple.ch --org kfisa --role admin
hgdc org members role bob@exemple.ch --org kfisa --role member
hgdc org members remove bob@exemple.ch --org kfisa --yes
hgdc org projects create --org kfisa --name "Site vitrine" --kind hosted
hgdc org allowlist add ada@exemple.ch
```

Retirer un membre, transférer la propriété, retirer un projet ou l'icône demandent `--yes` hors terminal.
`org branding set` écrit les deux réglages à chaque fois : donne-les tous deux, une valeur vide (`""`) retire le
réglage. La liste d'accès est commune à toute l'instance ; `--org` ne sert qu'à choisir la clé déléguée. Restent à la
console : créer une organisation, la quitter, répondre à une invitation (gestes d'une personne pour elle-même), et
déposer une icône.

### Clés et valeurs (équipe HGDC)

Créer une clé d'API, révoquer une clé d'E-mails, de Surveillance, de Statistiques ou de Documentation, et lire la
valeur d'une variable de Déploiements suivent la règle de `org` et de `billing` : seulement le jeton personnel d'un
compte de l'équipe HGDC, admin de l'organisation visée (`--org`). Les choix et les plafonds sont ceux de la console :
nom, accès ou droits, durée (`--expires 30|90|365|never`, 90 jours par défaut), cases « Lire l'organisation » et
« Lire la facturation » (accès complet seulement), clé d'envoi d'E-mails limitée à un domaine (`--domain`), clé de
Déploiements limitée à un projet (`--project`, droits d'un dépôt par défaut). La clé créée est une clé ordinaire à ton
nom : elle survit à `hgdc logout`, comme une clé créée dans la console.

```sh
hgdc keys create --org kfisa --name CI --read-org > cle.txt
hgdc mail keys create --org kfisa --name Formulaire --access send --domain kfisa.ch
hgdc status keys revoke <id> --org kfisa --yes
hgdc env get SITE_URL --project site --org kfisa --target production
```

La clé créée et la valeur lue ne sortent que sur stdout (dans l'objet avec `--json`), jamais dans un message ni dans
`--debug` : redirige-les vers un fichier ou un gestionnaire de secrets, pas dans un journal. Une variable sensible ne
se relit jamais, et chaque lecture entre au journal du coffre (`hgdc env audit`). Révoquer demande `--yes` hors
terminal ; une clé d'E-mails révoquée met ses webhooks en pause. Une clé de Déploiements se révoque toujours par
`hgdc keys revoke`, avec toute clé d'accès complet.

### Suivre les tickets (équipe HGDC)

`tickets` lit et écrit les projets suivis, les tickets et les heures de Tickets. Toutes ses commandes, lectures
comprises, demandent le jeton personnel d'un compte de l'équipe HGDC (`hgdc login`, sans `--module`) ; l'organisation
est celle de `--org`. Sans jeton personnel, la CLI n'appelle rien (code 3). Un projet suivi se désigne par son slug
(`hgdc`), un ticket par sa clé (`BAS-12`).

```sh
hgdc tickets projects create --org hgdc --name Vitrine --key VIT --group produit
hgdc tickets create hgdc --title "Corriger l'export CSV" --type bug --assignee claude --step "Corriger" --step "Tester"
hgdc tickets list hgdc --status encours --assignee claude
hgdc tickets update BAS-12 --status revue --done-step 1 --done-step 2
hgdc tickets done BAS-12 --report "Export corrigé et testé. Reste : la doc."
hgdc tickets time log hgdc --duration 1h30 --ticket BAS-12 --note "Export CSV"
```

`update` n'envoie que les options données ; un texte vide (`--due ""`) vide le champ. Les étapes s'envoient en
entier : avec `--step` (ajoutée à la fin) ou `--done-step <n>` (cochée, 1 pour la première), la CLI lit d'abord les
étapes du ticket. `list` ne demande au serveur que l'état (`--status`) ; le type et la personne se filtrent dans la CLI.
`--parent` prend l'identifiant de l'objectif (champ `id` de `tickets get`), pas sa clé. Un projet naît actif, avec la
teinte 296 (violet) sans `--hue` ; `--link "libellé;https://…"` et `--rate` (taux horaire en CHF) suivent la console,
et `--link` remplace tous les liens. `time log` prend la durée en minutes (`--minutes 90`) ou comme dans la console
(`--duration 1h30`, `1.5`, `90m`), le jour d'aujourd'hui à Zurich sans `--date`, et compte le temps facturable sans
`--no-billable`. Supprimer un ticket ou une saisie demande `--yes` hors terminal ; les heures d'un ticket supprimé
restent, sans ticket. Supprimer un projet suivi reste à la console. Aucune commande de `tickets` n'entre dans
`hgdc mcp`.

## Rendre un site modifiable

Un site Astro statique peut se modifier dans l'Espace HGDC : on ouvre la page, on clique sur un texte ou une image, on publie.
Le contenu reste dans le dépôt du site, en JSON. Le site public ne change pas.

1. Installer le paquet : `npm install @hgdc/cli --save-exact` (0.21.0 ou plus récent).
2. Mettre les textes dans `src/content/*.json`, un fichier par page ou par sujet. Un texte traduit s'écrit
   `{ "en": "About", "fr": "À propos" }` ; une image, `"/images/photo.webp"`.
3. Ajouter l'intégration dans `astro.config.mjs` :

```js
import hgdc from "@hgdc/cli/astro"

export default defineConfig({
  integrations: [
    hgdc({
      locales: ["en", "fr"],
      defaultLocale: "en",
      files: { home: "Accueil", team: "Équipe" },
    }),
  ],
})
```

4. Lire le contenu dans les pages :

```astro
---
import { localizer, rich } from "@hgdc/cli/content"
import home from "../content/home.json"

const content = localizer(["en", "fr"], "en")(home, "fr")
---
<h1 set:html={rich(content.title)} />
<p>{content.intro}</p>
```

5. Déployer en production, puis activer « Contenu modifiable » dans l'onglet Contenu du projet, dans Déploiements. Le projet
   doit être relié à son dépôt GitHub.

Rien d'autre n'est obligatoire. L'option `fields` nomme ou borne un champ, par son adresse (`*` vaut un rang ou une
langue) :

```js
fields: {
  "home#hero/title/*": { type: "rich", label: "Titre", accent: "Mot d'accent" },
  "home#cards": { fixed: true, label: "Cartes" },
  "team#*/id": { hidden: true, from: "name" },
  "seo#*/title/*": { label: "Titre dans Google", max: 60 },
}
```

| Réglage   | Effet                                                                                        |
| --------- | -------------------------------------------------------------------------------------------- |
| `type`    | `text`, `multiline`, `rich` (gras, accent, lien), `image`, `link`, `number`, `code` (caché) |
| `label`   | le nom montré dans l'éditeur                                                                 |
| `options` | une liste de choix                                                                           |
| `max`     | la longueur conseillée ; l'éditeur prévient au-delà                                          |
| `fixed`   | une liste dont les éléments ne s'ajoutent, ne se retirent et ne se déplacent pas             |
| `hidden`  | le champ ne se montre pas                                                                    |
| `from`    | un identifiant caché, tiré d'un champ voisin quand on ajoute un élément                      |

Une liste garde toujours un élément, car l'éditeur en ajoute un par copie. Une liste vide n'y paraît pas : lui donner un
premier élément, vide au besoin, que la page ignore.

Au build, l'intégration construit le site une seconde fois dans `/_basalte/site`, hors des moteurs de recherche. Si cette
version échoue, le site public part quand même. Le site doit être statique, sans adaptateur, et le dossier du contenu
s'appeler `content` ou `contenu`.

Le contenu entier, champs cachés compris, part avec le déploiement pour que l'Espace HGDC le lise ; il ne se sert à personne
d'autre. Les scripts de la page modifiable, eux, le reçoivent : ne pas ranger de secret dans ces fichiers.

Un texte comparé, coupé ou mis en majuscules par le code passe d'abord par `unmark(texte)` : dans la version modifiable,
il porte l'adresse de son champ en caractères invisibles.

## Pour un agent (MCP)

`hgdc mcp` est un serveur MCP en stdio. Ses outils sont des commandes de la CLI : `whoami`, `projects_list`,
`deployments_list`, `deployments_get`, `domains_list`, `domains_get`, `logs`, `env_list`, `mail_list`, `mail_account`,
`mail_domains_list`, `mail_contacts_list`, `mail_broadcasts_list`, `status_monitors_list`, `status_monitors_get`, `status_incidents_list` et
`status_incidents_get` : seulement des lectures. Le schéma d'entrée d'un outil reprend les options de sa commande. Un outil rend le JSON de
`hgdc <commande> --json`. En cas d'erreur, il rend `isError: true`, avec le message et le remède.

La clé suit la même voie que la CLI : `hgdc login` une fois, ou `HGDC_TOKEN` (et `HGDC_MAIL_TOKEN`,
`HGDC_STATUS_TOKEN`, `HGDC_ANALYTICS_TOKEN`, `HGDC_DOCS_TOKEN`) dans l'environnement du serveur. Elle ne passe jamais par un outil et aucun outil ne la rend.

Dans Claude Code :

```sh
claude mcp add hgdc -- npx -y @hgdc/cli@0.23.0 mcp
```

Sous Windows, sans WSL : `claude mcp add hgdc -- cmd /c npx -y @hgdc/cli@0.23.0 mcp`.

Dans Cursor, fichier `.cursor/mcp.json` du projet (ou `~/.cursor/mcp.json`) :

```json
{ "mcpServers": { "hgdc": { "command": "npx", "args": ["-y", "@hgdc/cli@0.23.0", "mcp"] } } }
```

Restent hors du MCP, et donc dans la CLI :

- `deploy` envoie un dossier du poste et dure des minutes. L'agent a un terminal pour `npx @hgdc/cli deploy`.
- `env set` : la valeur passerait par le modèle.
- `deployments promote`, `deployments rollback`, `deployments delete`, `env remove`, `projects delete`,
  `domains remove` et `keys revoke` changent la production ou effacent quelque chose. Un
  agent pourrait les lancer sur la foi d'un texte lu (un e-mail, une ligne de journal). La CLI les garde, avec `--yes`.
- `mail send`, pour la même raison : un texte lu par l'agent ferait partir un e-mail du domaine vérifié du client, vers
  n'importe quel destinataire.
- Toute autre écriture (domaines, domaines d'envoi, projets, `deployments cancel` et `redeploy`, contacts et leur
  import, listes, campagnes et leur essai, webhooks, moniteurs, incidents et leurs gestes de la console, maintenances,
  `pause` et `resume`, pages de statut, composants, domaine propre, abonnés, canaux et leur essai, alertes entrantes),
  pour la même raison. `domains check` en fait
  partie : il relance une vérification et prend sur la limite de l'organisation.
- Les lectures sans besoin d'agent constaté : `mail get`, modèles, listes, webhooks et leurs livraisons, pages,
  maintenances, `projects get`, `deployments rollback-targets`, `env audit`, `keys list`, `mail domains get`,
  `mail contacts fields`, `mail keys list`, et celles de la 0.11.0 : `status pages get`, composants, domaine propre,
  canaux et leurs envois, alertes entrantes, contrôles et pannes d'un moniteur, `status keys list`. Et `login`,
  `logout`.
- Les commandes de la 0.12.0 (`analytics`, `docs`, `org`, `billing`) : écritures, ou lectures qui ne tiennent pas sous
  le plafond (voir plus bas).
- `status subscribers list`, `org members` et `org activity` : des adresses e-mail, données personnelles, n'ont rien à
  faire dans le contexte d'un modèle.
- `env get` et les `keys create` : une valeur ou une clé n'a rien à faire dans le contexte d'un modèle.
- `link`, `unlink` et les téléchargements (`analytics export`, `billing … download`), qui écrivent sur le poste.

Les outils qui demandent un projet lisent aussi le lien du dossier où le serveur a été lancé.

Le serveur ne donne pas non plus `--api` (la clé partirait vers une autre adresse), `--html-file` (lirait un fichier
du poste) ni `--follow` et `--wait` (ne finissent pas). Chaque outil coûte du contexte à chaque requête de l'agent : les dix-sept
outils font environ 6 930 caractères (mesuré le 2026-12-01, 0.13.0), soit 1 750 à 2 350 jetons, environ 100 de plus par outil.
Le test garde la liste sous 7 000 caractères. C'est pourquoi la 0.11.0 n'ajoute aucun outil : `status channels list`
coûterait 280 caractères de plus, `status pages get` 398. La 0.12.0 n'en ajoute aucun non plus, ni la 0.13.0. Les lectures qui
serviraient le plus à un agent, et ce qu'elles coûteraient : `org show` 237 caractères, `analytics sites list` 445,
`docs publications` 588, `analytics report` 1 192 (ses options de période et de filtre). Un outil de plus demande d'en
retirer un, ou de relever ce plafond en connaissance de cause.

Le serveur sert MCP 2026-07-28 (version et capacités dans `_meta` de chaque requête, `server/discover`) et les
révisions 2025-11-25, 2025-06-18 et 2025-03-26 par `initialize`.

## Ce que la CLI ne fait pas

La CLI fait ce que fait la console de l'Espace HGDC (état au 2026-12-02), à l'exception de ce qui demande un navigateur :

- installer l'app GitHub pour l'organisation (`projects git` importe ensuite les dépôts qu'elle couvre) ;
- déposer une image ou un fichier : image de la médiathèque d'E-mails, images d'une page de statut, icône de
  l'organisation, fichier ou contrat de la facturation ;
- les passkeys, la double authentification et le mot de passe d'un compte ;
- signer un contrat (un admin du client, avec le code reçu par e-mail).

Certains gestes restent à l'application exprès, pour une personne connectée : créer, quitter ou supprimer une
organisation, répondre à une invitation, poser les enregistrements d'un domaine d'envoi chez Cloudflare (jeton d'un
tiers), « Vérifier mon site » de Statistiques (le serveur de l'application lit la page). Créer une clé d'API, en
révoquer une (hors Déploiements) et lire la valeur d'une variable passent par la console, ou par la CLI pour l'équipe
HGDC (voir [Clés et valeurs](#clés-et-valeurs-équipe-hgdc)). La console de l'équipe d'E-mails (`mail admin`) agit sur
l'organisation de `--org` : il faut en être admin.

## Clé

La CLI cherche la clé dans cet ordre :

0. pour `mail`, `status`, `analytics` et `docs` seulement : `HGDC_MAIL_TOKEN`, `HGDC_STATUS_TOKEN`,
   `HGDC_ANALYTICS_TOKEN` ou `HGDC_DOCS_TOKEN` ;
1. `HGDC_TOKEN_FILE` : un fichier, lu puis retiré (c'est la voie de l'action) ;
2. `HGDC_TOKEN` ;
3. le fichier écrit par `hgdc login` : `~/.config/hgdc/auth.json`, ou
   `$XDG_CONFIG_HOME/hgdc/auth.json`. Il note le module de la clé : une clé d'E-mails n'y sert pas à Déploiements.

Une clé vaut pour un seul module : une clé de Déploiements (`hgdc_host_…`) n'ouvre pas E-mails
(`hgdc_mail_…`). Qui n'utilise qu'un module pose sa clé dans `HGDC_TOKEN`. Qui en utilise plusieurs pose chaque clé
dans la variable de son module, et `HGDC_TOKEN` reste la clé de Déploiements. C'est la voie la plus simple : pas
d'option `--token-file`, pas de fichier par module, et aucune clé ne passe en option.

`org` et `billing` ont leur règle : ils essaient chaque clé trouvée, module par module, et passent à la suivante sur
un refus 403 (voir [Quelle clé pour quel geste](#quelle-clé-pour-quel-geste)).

Jamais en option : une option se lit dans la liste des processus de la machine et dans l'historique du terminal. Une
sortie ne montre jamais la clé, seulement son préfixe et ses quatre derniers caractères.

```sh
doppler secrets get HGDC_TOKEN --plain | hgdc login --token-stdin
```

`hgdc logout` révoque la clé enregistrée (`POST /api/v1/device/revoke`), puis retire le fichier. Une clé de
`HGDC_TOKEN` n'est jamais révoquée. Si l'API ne répond pas ou ne connaît pas encore cette route, le fichier part
quand même, la commande sort en 0 et dit que la clé reste active (`"revoked": false` en `--json`) : révoque-la dans
l'application, page « Clés d'API » du module.

Le fichier est créé en mode `600` dans un dossier `700`. Sous Windows, ce mode n'a pas d'effet : Node n'y règle que
la lecture seule. Le fichier hérite des droits de `%USERPROFILE%`, que seuls l'utilisateur, les administrateurs et
`SYSTEM` peuvent lire par défaut.

## Codes de sortie

| Code | Sens                                                       |
| ---- | ---------------------------------------------------------- |
| 0    | succès                                                     |
| 1    | erreur : build raté, déploiement en erreur ou annulé       |
| 2    | usage : commande ou option inconnue, valeur manquante      |
| 3    | authentification : clé absente ou refusée (401, 403)       |
| 4    | introuvable : identifiant inconnu (projet, déploiement, domaine, clé, e-mail, contact, campagne, webhook, moniteur, incident, site, doc, facture, contrat, fichier) (404) |
| 5    | refus de l'API : validation, conflit (autres 4xx)          |
| 6    | réseau ou serveur : l'API ne répond pas, erreur 5xx, limite de débit (429) |

Un refus de l'API (problem+json) donne son statut, son motif et le message de chaque champ refusé. Après un 429, la CLI
attend le délai de `Retry-After` et réessaie, si ce délai ne dépasse pas 60 s. Sinon elle sort en 6, et le remède donne
le délai.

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
- Un `hgdc.json` (contenu d'un `vercel.json`) passe au build sous le nom `vercel.json`, puis reprend son nom. Les
  deux fichiers ensemble : refusé.
- Chaque appel a un délai. Une lecture, un envoi de fichier ou une erreur 5xx se rejouent, quatre essais au plus ; une
  création de déploiement ne se réessaie que sur un 429, puisqu'elle a pu avoir lieu. L'attente avant un nouvel essai
  est tirée au hasard sous un plafond qui double (1 s, 2 s, 4 s, 15 s au plus), sans jamais passer sous `Retry-After` :
  des clients coupés ensemble ne reviennent pas ensemble.
- Un refus de l'API s'affiche avec son statut, son motif et le message de chaque champ refusé.
- Un build raté ou annulé est marqué comme tel dans la console.

## Ancien nom

Ce qui portait le nom `basalte` marche encore. Le nouveau nom passe devant quand les deux sont là.

| Avant                                             | Maintenant                                  |
| ------------------------------------------------- | ------------------------------------------- |
| `npx basalte …`, `npx -p basalte basalte-deploy`   | `npx @hgdc/cli …`, `npx @hgdc/cli deploy`             |
| variables `BASALTE_TOKEN`, `BASALTE_ORG`, etc.     | `HGDC_TOKEN`, `HGDC_ORG`, etc.              |
| `basalte.json`                                    | `hgdc.json` (un seul des deux par projet)   |
| `.basalte/project.json`                           | `.hgdc/project.json`                        |
| `~/.config/basalte/auth.json`                     | `~/.config/hgdc/auth.json`, à la prochaine connexion |
| `basalte/content`, `basalte/astro`                | `@hgdc/cli/content`, `@hgdc/cli/astro`                |

Le paquet npm `basalte` reste publié : même code, même version.

## Développer

```sh
npm ci
npm run check   # types (tsc strict sur le JavaScript) et tests
```

Aucune dépendance d'exécution : Node seul. Les tests montent une fausse API en local et lancent l'exécutable
lui-même, avec un faux `npx` à la place de `vercel build`.

Une commande est une classe qui hérite de `Command` (`src/command.js`) et ne définit que `run`. Elle n'existe que si
elle figure dans le registre (`src/registry.js`), d'où sortent l'aide et `--help --json`.
Une commande qui appelle l'API d'un module (`mail`, `status`, `analytics`, `docs`) hérite d'`ApiCommand`
(`src/api-command.js`), qui porte l'option `--api`, la clé du module et le client HTTP. `org` et `billing` héritent
d'`OrgCommand`, qui essaie les clés une à une. Les téléchargements passent par `src/download.js`, la mise en forme
des nombres, des montants et des dates par `src/format.js`.

Les versions sont des étiquettes `vX.Y.Z`. Une étiquette `v*` publie le paquet `@hgdc/cli` sur npm, puis le même code sous
l'ancien nom `basalte`, avec leur provenance (`release.yml`, trusted publishing) : `npx @hgdc/cli` prend la dernière version publiée.

## Licence

MIT.
