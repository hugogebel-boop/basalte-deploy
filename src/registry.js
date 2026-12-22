// Le registre : la seule liste des commandes. L'aide, `--help --json`, la doc et les outils de `basalte mcp` en sortent,
// et le choix d'une commande par son nom se fait ici seulement.

import { readFileSync } from "node:fs"

import { DeployCommand } from "./commands/deploy.js"
import {
  CancelCommand,
  DeploymentDeleteCommand,
  DeploymentsGetCommand,
  DeploymentsListCommand,
  PromoteCommand,
  RedeployCommand,
  RollbackCommand,
  RollbackTargetsCommand,
} from "./commands/deployments.js"
import { DomainsAddCommand, DomainsCheckCommand, DomainsGetCommand, DomainsListCommand, DomainsRemoveCommand, DomainsSetCommand } from "./commands/domains.js"
import { ProjectsCreateCommand, ProjectsDeleteCommand, ProjectsGetCommand, ProjectsListCommand, ProjectsUpdateCommand } from "./commands/projects.js"
import { EnvAuditCommand, EnvGetCommand, EnvListCommand, EnvRemoveCommand, EnvSetCommand } from "./commands/env.js"
import { KeysListCommand, KeysRevokeCommand, ModuleKeysListCommand } from "./commands/keys.js"
import { LinkCommand, UnlinkCommand } from "./commands/link.js"
import { LogsCommand } from "./commands/logs.js"
import { LoginCommand, LogoutCommand } from "./commands/login.js"
import { OrgsCommand, SwitchCommand } from "./commands/orgs.js"
import { McpCommand } from "./commands/mcp.js"
import { MailCancelCommand, MailGetCommand, MailListCommand, MailRescheduleCommand, MailSendCommand } from "./commands/mail.js"
import { MailAccountCommand, MailKeysListCommand } from "./commands/mail-account.js"
import {
  ContactsAddCommand,
  ContactsFieldsCommand,
  ContactsGetCommand,
  ContactsListCommand,
  contactsRemove,
  ContactsUpdateCommand,
  ListsAddCommand,
  ListsListCommand,
  listsRemove,
} from "./commands/mail-audience.js"
import {
  BroadcastsCancelCommand,
  BroadcastsCreateCommand,
  BroadcastsDuplicateCommand,
  BroadcastsGetCommand,
  BroadcastsListCommand,
  broadcastsRemove,
  BroadcastsSendCommand,
  BroadcastsTestCommand,
  BroadcastsUpdateCommand,
  TemplatesGetCommand,
  TemplatesListCommand,
} from "./commands/mail-broadcasts.js"
import { MailDomainsAddCommand, MailDomainsGetCommand, MailDomainsListCommand, MailDomainsRemoveCommand, MailDomainsVerifyCommand } from "./commands/mail-domains.js"
import { ContactsImportCommand } from "./commands/mail-import.js"
import {
  WebhooksAddCommand,
  WebhooksDeliveriesCommand,
  WebhooksGetCommand,
  WebhooksListCommand,
  webhooksRemove,
  WebhooksUpdateCommand,
} from "./commands/mail-webhooks.js"
import {
  MonitorActionCommand,
  MonitorsCreateCommand,
  MonitorChecksCommand,
  monitorsDelete,
  MonitorsGetCommand,
  MonitorsListCommand,
  MonitorOutagesCommand,
  MonitorsUpdateCommand,
  StatusKeysListCommand,
} from "./commands/status.js"
import {
  EventsListCommand,
  IncidentsCreateCommand,
  incidentsDelete,
  IncidentsEditUpdateCommand,
  IncidentsGetCommand,
  IncidentsMergeCommand,
  IncidentsRenameCommand,
  IncidentsTakeOverCommand,
  IncidentsResolveCommand,
  IncidentsUpdateCommand,
  MaintenancesCreateCommand,
  PagesListCommand,
} from "./commands/status-incidents.js"
import {
  ComponentsAddCommand,
  ComponentsListCommand,
  ComponentsRemoveCommand,
  ComponentsUpdateCommand,
  PagesCreateCommand,
  pagesDelete,
  PagesGetCommand,
  PagesPublishCommand,
  pagesUnpublish,
  PagesUpdateCommand,
} from "./commands/status-pages.js"
import {
  PageDomainGetCommand,
  PageDomainRemoveCommand,
  PageDomainSetCommand,
  PageDomainVerifyCommand,
  SubscribersListCommand,
  SubscribersRemoveCommand,
} from "./commands/status-domain.js"
import {
  ChannelsAddCommand,
  ChannelsDeliveriesCommand,
  ChannelsListCommand,
  channelsRemove,
  ChannelsTestCommand,
  InboundAddCommand,
  InboundGetCommand,
  InboundListCommand,
  inboundRemove,
  InboundRotateCommand,
  InboundUpdateCommand,
} from "./commands/status-alerts.js"
import { SitesAddCommand, SitesGetCommand, SitesListCommand, SitesRemoveCommand, SitesRetryCommand, SitesSnippetCommand, SitesUpdateCommand } from "./commands/analytics.js"
import { ExportCommand, RealtimeCommand, ReportCommand } from "./commands/analytics-report.js"
import {
  DocsCreateCommand,
  DocsFeedbackCommand,
  DocsGetCommand,
  DocsListCommand,
  DocsPublicationsCommand,
  DocsRemoveCommand,
  DocsSyncCommand,
  DocsUpdateCommand,
  OnboardingFinishCommand,
  OnboardingStepCommand,
} from "./commands/docs.js"
import { OrgActivityCommand, OrgMembersCommand, OrgProjectsCommand, OrgShowCommand } from "./commands/org.js"
import {
  ContractsDownloadCommand,
  ContractsGetCommand,
  ContractsListCommand,
  FilesDownloadCommand,
  FilesListCommand,
  InvoicesDownloadCommand,
  InvoicesGetCommand,
  InvoicesListCommand,
  ProfileCommand,
  SchedulesCommand,
} from "./commands/billing.js"
import { billingWrites } from "./commands/billing-writes.js"
import { hostKeysCreate, moduleKeyWrites } from "./commands/key-writes.js"
import { orgWrites } from "./commands/org-writes.js"
import { WhoamiCommand } from "./commands/whoami.js"
import { projectsGit } from "./commands/projects-git.js"
import { mailStudio } from "./commands/mail-studio.js"
import { statusTools } from "./commands/status-tools.js"
import { ticketsItems } from "./commands/tickets.js"
import { ticketsBoards } from "./commands/tickets-boards.js"
import { ticketsSheet } from "./commands/tickets-sheet.js"
import { contacts } from "./commands/contacts.js"
import { ledgerBook } from "./commands/ledger.js"
import { ledgerMovements } from "./commands/ledger-movements.js"
import { ledgerReceipts } from "./commands/ledger-receipts.js"
import { COMMON } from "./command.js"
import { EXIT_HELP, usageError } from "./errors.js"

export const VERSION = /** @type {{ version: string }} */ (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
).version

export const COMMANDS = [
  new DeployCommand(),
  new WhoamiCommand(),
  new LoginCommand(),
  new LogoutCommand(),
  new OrgsCommand(),
  new SwitchCommand(),
  new LinkCommand(),
  new UnlinkCommand(),
  new ProjectsListCommand(),
  new ProjectsGetCommand(),
  new ProjectsCreateCommand(),
  new ProjectsUpdateCommand(),
  new ProjectsDeleteCommand(),
  ...projectsGit(),
  new DeploymentsListCommand(),
  new DeploymentsGetCommand(),
  new PromoteCommand(),
  new RollbackCommand(),
  new RollbackTargetsCommand(),
  new CancelCommand(),
  new RedeployCommand(),
  new DeploymentDeleteCommand(),
  new DomainsListCommand(),
  new DomainsGetCommand(),
  new DomainsAddCommand(),
  new DomainsCheckCommand(),
  new DomainsSetCommand(),
  new DomainsRemoveCommand(),
  new LogsCommand(),
  new EnvListCommand(),
  new EnvSetCommand(),
  new EnvRemoveCommand(),
  new EnvAuditCommand(),
  new EnvGetCommand(),
  new KeysListCommand(),
  new KeysRevokeCommand(),
  hostKeysCreate(),
  new MailSendCommand(),
  new MailListCommand(),
  new MailGetCommand(),
  new MailCancelCommand(),
  new MailRescheduleCommand(),
  new MailAccountCommand(),
  new MailDomainsListCommand(),
  new MailDomainsGetCommand(),
  new MailDomainsAddCommand(),
  new MailDomainsVerifyCommand(),
  new MailDomainsRemoveCommand(),
  mailStudio.domainsProject(),
  new ContactsListCommand(),
  new ContactsGetCommand(),
  new ContactsAddCommand(),
  new ContactsUpdateCommand(),
  contactsRemove(),
  mailStudio.contactsStatus(),
  new ContactsImportCommand(),
  new ContactsFieldsCommand(),
  new ListsListCommand(),
  new ListsAddCommand(),
  listsRemove(),
  new TemplatesListCommand(),
  new TemplatesGetCommand(),
  mailStudio.templatesCreate(),
  mailStudio.templatesUpdate(),
  mailStudio.templatesRemove(),
  mailStudio.brandsGet(),
  mailStudio.brandsSet(),
  mailStudio.assetsList(),
  mailStudio.assetsRemove(),
  new BroadcastsListCommand(),
  new BroadcastsGetCommand(),
  new BroadcastsCreateCommand(),
  new BroadcastsUpdateCommand(),
  broadcastsRemove(),
  new BroadcastsDuplicateCommand(),
  new BroadcastsTestCommand(),
  new BroadcastsSendCommand(),
  new BroadcastsCancelCommand(),
  new WebhooksListCommand(),
  new WebhooksGetCommand(),
  new WebhooksAddCommand(),
  new WebhooksUpdateCommand(),
  webhooksRemove(),
  new WebhooksDeliveriesCommand(),
  new MailKeysListCommand(),
  ...moduleKeyWrites("mail"),
  mailStudio.settingsRetention(),
  mailStudio.settingsQuota(),
  ...mailStudio.admin(),
  new MonitorsListCommand(),
  new MonitorsGetCommand(),
  new MonitorsCreateCommand(),
  new MonitorsUpdateCommand(),
  monitorsDelete(),
  new MonitorActionCommand("pause", "Met un moniteur en pause : plus de contrôle ni d'alerte"),
  new MonitorActionCommand("resume", "Reprend la surveillance d'un moniteur en pause"),
  new MonitorChecksCommand(),
  new MonitorOutagesCommand(),
  statusTools.monitorsProject(),
  new EventsListCommand("incidents"),
  new IncidentsGetCommand(),
  new IncidentsCreateCommand(),
  new IncidentsUpdateCommand(),
  new IncidentsResolveCommand(),
  new IncidentsRenameCommand(),
  new IncidentsEditUpdateCommand(),
  new IncidentsTakeOverCommand(),
  new IncidentsMergeCommand(),
  incidentsDelete(),
  new EventsListCommand("maintenances"),
  new MaintenancesCreateCommand(),
  new PagesListCommand(),
  new PagesGetCommand(),
  new PagesCreateCommand(),
  new PagesUpdateCommand(),
  new PagesPublishCommand(),
  statusTools.pagesTestEmail(),
  pagesUnpublish(),
  pagesDelete(),
  new PageDomainGetCommand(),
  new PageDomainSetCommand(),
  new PageDomainVerifyCommand(),
  new PageDomainRemoveCommand(),
  new SubscribersListCommand(),
  new SubscribersRemoveCommand(),
  new ComponentsListCommand(),
  new ComponentsAddCommand(),
  new ComponentsUpdateCommand(),
  new ComponentsRemoveCommand(),
  new ChannelsListCommand(),
  new ChannelsAddCommand(),
  channelsRemove(),
  new ChannelsTestCommand(),
  new ChannelsDeliveriesCommand(),
  statusTools.channelsReminder(),
  statusTools.channelsResend(),
  new InboundListCommand(),
  new InboundGetCommand(),
  new InboundAddCommand(),
  new InboundUpdateCommand(),
  new InboundRotateCommand(),
  statusTools.inboundTest(),
  inboundRemove(),
  new StatusKeysListCommand(),
  ...moduleKeyWrites("status"),
  new SitesListCommand(),
  new SitesGetCommand(),
  new SitesAddCommand(),
  new SitesUpdateCommand(),
  new SitesRetryCommand(),
  new SitesSnippetCommand(),
  new SitesRemoveCommand(),
  new ReportCommand(),
  new RealtimeCommand(),
  new ExportCommand(),
  new ModuleKeysListCommand("analytics"),
  ...moduleKeyWrites("analytics"),
  new DocsListCommand(),
  new DocsGetCommand(),
  new DocsCreateCommand(),
  new DocsUpdateCommand(),
  new DocsRemoveCommand(),
  new DocsSyncCommand(),
  new DocsPublicationsCommand(),
  new DocsFeedbackCommand(),
  new OnboardingStepCommand(),
  new OnboardingFinishCommand(),
  new ModuleKeysListCommand("docs"),
  ...moduleKeyWrites("docs"),
  new OrgShowCommand(),
  new OrgMembersCommand(),
  new OrgProjectsCommand(),
  new OrgActivityCommand(),
  ...orgWrites(),
  new InvoicesListCommand(),
  new InvoicesGetCommand(),
  new InvoicesDownloadCommand(),
  new ContractsListCommand(),
  new ContractsGetCommand(),
  new ContractsDownloadCommand(),
  new FilesListCommand(),
  new FilesDownloadCommand(),
  new ProfileCommand(),
  new SchedulesCommand(),
  ...billingWrites(),
  ...ticketsItems(),
  ...ticketsBoards(),
  ...ticketsSheet(),
  ...contacts(),
  ...ledgerBook(),
  ...ledgerMovements(),
  ...ledgerReceipts(),
]

/**
 * Les outils de `basalte mcp` : peu, parce que chacun coûte du contexte à chaque requête de l'agent (environ 100 jetons
 * par outil ; mesure dans le README). Seulement des lectures : aucune écriture n'y entre, un texte que l'agent a lu
 * (un e-mail, une ligne de journal) ne doit rien pouvoir changer. Hors du MCP : `deploy` (envoie un dossier du poste et
 * dure des minutes : l'agent a un terminal pour `npx basalte deploy`), `env set` (la valeur passerait par le modèle),
 * toute écriture ou suppression (`promote`, `rollback`, `env remove`, `mail send`, contacts, campagnes, webhooks,
 * moniteurs, incidents ; la CLI les garde, avec `--yes` pour ce qui ne se rattrape pas), `login`, `logout`, `link`,
 * `unlink` (écrivent sur le poste), et les lectures sans besoin d'agent constaté (`mail get`, modèles, listes, pages,
 * maintenances, webhooks). `deployments get` y entre, sans --wait : l'état d'un déploiement après un `npx basalte
 * deploy`. Depuis la 0.8.0, quatre lectures de plus, demandées pour suivre l'audience, une campagne, un moniteur et un
 * incident : `mail contacts list`, `mail broadcasts list`, `status monitors get`, `status incidents get`. Depuis la
 * 0.9.0, `domains list` et `domains get` : l'état d'un domaine et les enregistrements DNS qui manquent. Les gestes de la
 * 0.9.0 (domaines, projets, annulation, redéploiement, suppression, révocation) restent dehors : ce sont des écritures.
 * Ses autres lectures aussi, sans besoin d'agent constaté : `deployments rollback-targets`, `env audit`, `keys list`.
 * Depuis la 0.10.0, `mail domains list` (l'état des domaines d'envoi et des enregistrements qui manquent) et
 * `mail account` (quota et envois du jour) : 17 outils. Les autres commandes de la 0.10.0 restent dehors : écritures
 * (domaines d'envoi, import, campagnes, essai qui envoie un vrai e-mail) ou lectures sans besoin constaté (`mail domains
 * get`, `mail contacts fields`, `mail webhooks deliveries`, `mail keys list`).
 * La 0.11.0 n'en ajoute aucun : la liste fait 6 973 caractères pour un plafond de 7 000 (test de `mcp.test.js`), et
 * `status channels list` en coûterait 280, `status pages get` 398. Ses autres commandes (pages, composants, domaine,
 * abonnés, canaux, alertes entrantes, gestes sur un incident) écrivent, ou lisent des données personnelles (abonnés) ou
 * sans besoin d'agent constaté (contrôles, pannes, clés).
 * La 0.12.0 n'en ajoute aucun non plus, pour le même plafond, ni la 0.13.0 (`analytics keys list`, `docs keys list`,
 * `billing contracts download`). Les lectures les plus utiles à un agent, et leur coût :
 * `org show` 237 caractères, `analytics sites list` 445, `docs publications` 588, `analytics report` 1 192 (ses
 * options de période et de filtre). Les ajouter demande de relever le plafond en connaissance de cause (README).
 * `env get` et les `keys create` n'y entreront jamais : une valeur ou une clé passerait par le modèle.
 * `org members` et `org activity` n'y entreront pas : des adresses e-mail. Les téléchargements écrivent sur le poste.
 * Les lectures de `tickets` et de `contacts` n'y entrent pas non plus, pour le même plafond ; elles demandent en plus le jeton personnel
 * d'un compte de l'équipe HGDC.
 * Raisons et mesure : section 10 du plan (`docs/audit/2026-11-cli-plan.md` de basalte).
 */
const MCP_TOOLS = [
  "whoami",
  "projects list",
  "deployments list",
  "deployments get",
  "domains list",
  "domains get",
  "logs",
  "env list",
  "mail list",
  "mail account",
  "mail domains list",
  "mail contacts list",
  "mail broadcasts list",
  "status monitors list",
  "status monitors get",
  "status incidents list",
  "status incidents get",
]
COMMANDS.push(
  new McpCommand(
    MCP_TOOLS.map((name) => {
      const command = COMMANDS.find((candidate) => candidate.name === name)
      if (!command) throw new Error(`Outil MCP sans commande : ${name}.`)
      if (command.effect !== "read") throw new Error(`Outil MCP qui écrit : ${name}.`)
      return command
    }),
    VERSION,
  ),
)

const MAX_WORDS = Math.max(...COMMANDS.map((command) => command.name.split(" ").length))

/**
 * La commande au nom le plus long qui ouvre la ligne (`status monitors pause` avant `status`), et le reste.
 * @param {string[]} argv
 */
export function findCommand(argv) {
  for (let size = MAX_WORDS; size >= 1; size--) {
    const command = COMMANDS.find((candidate) => candidate.name === argv.slice(0, size).join(" "))
    if (command) return { command, rest: argv.slice(size) }
  }
  const words = argv.slice(0, MAX_WORDS).filter((word) => !word.startsWith("-"))
  const family = COMMANDS.filter((command) => command.name.startsWith(`${argv[0]} `)).map((command) => command.name)
  throw usageError(`Commande inconnue : ${words.join(" ")}.`, family.length ? `Commandes proches : ${family.join(", ")}.` : undefined)
}

/** La famille d'une commande : son nom sans le dernier mot (`mail contacts`), ou le mot seul (`deploy`). @param {string} name */
const familyOf = (name) => (name.includes(" ") ? name.slice(0, name.lastIndexOf(" ")) : name)

/** L'aide générale, par produit ; une ligne par famille. */
const SECTIONS = /** @type {[string, [string, string][]][]} */ ([
  [
    "Déploiements",
    [
      ["deploy", "construit et déploie"],
      ["projects", "projets : création, réglages de build, suppression"],
      ["projects git", "dépôt GitHub : import, workflow, débranchement (app déjà installée)"],
      ["projects retention", "conservation des déploiements"],
      ["deployments", "déploiements, mise en production, retour arrière, annulation"],
      ["domains", "noms de domaine et enregistrements DNS"],
      ["logs", "journal d'un déploiement"],
      ["env", "variables d'environnement"],
      ["keys", "clés d'API de l'organisation"],
    ],
  ],
  [
    "E-mails",
    [
      ["mail", "e-mails envoyés ou programmés, compte du jour"],
      ["mail domains", "domaines d'envoi et enregistrements DNS"],
      ["mail contacts", "contacts"],
      ["mail lists", "listes de contacts"],
      ["mail templates", "modèles : lecture, création, modification, suppression"],
      ["mail brands", "marque des e-mails"],
      ["mail assets", "images de la médiathèque"],
      ["mail broadcasts", "campagnes"],
      ["mail webhooks", "webhooks et leurs livraisons"],
      ["mail keys", "clés d'API d'E-mails"],
      ["mail settings", "conservation, demande de hausse de la limite"],
      ["mail admin", "console de l'équipe HGDC : suspension, flux, validation, hausse"],
    ],
  ],
  [
    "Surveillance",
    [
      ["status monitors", "moniteurs, leurs contrôles et leurs pannes"],
      ["status incidents", "incidents et leurs mises à jour, fusion, suppression"],
      ["status maintenances", "maintenances"],
      ["status pages", "pages de statut : création, réglages, publication"],
      ["status pages domain", "domaine propre d'une page et enregistrements DNS"],
      ["status components", "composants d'une page"],
      ["status subscribers", "abonnés d'une page"],
      ["status channels", "canaux d'alerte et leurs envois"],
      ["status inbound", "alertes entrantes (format générique)"],
      ["status keys", "clés d'API de Surveillance"],
    ],
  ],
  [
    "Statistiques",
    [
      ["analytics sites", "sites suivis, réglages, balise à coller"],
      ["analytics", "tableau de bord, visiteurs en ce moment, export CSV"],
      ["analytics keys", "clés d'API de Statistiques"],
    ],
  ],
  [
    "Documentation",
    [
      ["docs projects", "docs : création, réglages, suppression"],
      ["docs", "synchronisation, publications, retours des lecteurs"],
      ["docs onboarding", "mise en route d'une doc"],
      ["docs keys", "clés d'API de Documentation"],
    ],
  ],
  [
    "Organisation et facturation (écritures : équipe HGDC, jeton personnel)",
    [
      ["org", "organisation, membres, projets, journal"],
      ["org members", "membres : invitation, rôle, retrait, transfert"],
      ["org projects", "projets : création, modification, retrait"],
      ["org branding", "personnalisation : nom affiché, couleur, icône"],
      ["org allowlist", "liste d'accès à l'inscription"],
      ["billing invoices", "factures et leur PDF, brouillons, publication, paiement"],
      ["billing contracts", "contrats et leur signature"],
      ["billing schedules", "abonnements : création, pause, émission"],
      ["billing profile", "profil de facturation"],
      ["billing files", "fichiers de l'onglet Fichiers"],
      ["billing", "profil de facturation, abonnements"],
    ],
  ],
  [
    "Tickets et contacts (équipe HGDC, jeton personnel)",
    [
      ["tickets", "tickets d'un projet suivi : création, suivi, clôture"],
      ["tickets projects", "projets suivis : création, réglages"],
      ["tickets time", "heures saisies sur un projet suivi"],
      ["tickets sheet", "fiche d'un projet suivi : son histoire et ses repères"],
      ["contacts", "clients et prospects : liste, ajout, relance"],
    ],
  ],
  [
    "Comptabilité (équipe HGDC, jeton personnel)",
    [
      ["ledger", "livre comptable : relevés, tri, écritures, extournes, justificatifs, états"],
      ["ledger years", "exercices : ouverture, clôture"],
      ["ledger receipts", "justificatifs PDF des pièces"],
      ["ledger rules", "règles de tri des mouvements"],
      ["ledger assets", "registre des biens amortis"],
    ],
  ],
  [
    "Clé, dossier et agent",
    [
      ["whoami", "la personne ou la clé utilisée"],
      ["login", "se connecter"],
      ["logout", "se déconnecter"],
      ["orgs", "tes organisations (jeton personnel)"],
      ["switch", "l'organisation par défaut (jeton personnel)"],
      ["link", "lier le dossier à un projet"],
      ["unlink", "retirer le lien"],
      ["mcp", "serveur MCP pour un agent"],
    ],
  ],
])

// Toute commande a sa ligne dans l'aide : une famille oubliée casse au chargement, donc dans les tests.
for (const command of COMMANDS) {
  if (!SECTIONS.some(([, families]) => families.some(([family]) => family === familyOf(command.name))))
    throw new Error(`Commande sans famille dans l'aide : ${command.name}.`)
}

/** Les verbes d'une famille entre parenthèses, « (list, get, add) » ; rien pour une commande seule (`deploy`). @param {string} family */
function verbsOf(family) {
  const verbs = COMMANDS.filter((command) => command.name !== family && familyOf(command.name) === family).map((command) => command.name.slice(family.length + 1))
  return verbs.length ? ` (${verbs.join(", ")})` : ""
}

const KEY_HELP = [
  "Clé : BASALTE_TOKEN, BASALTE_TOKEN_FILE, ou le fichier écrit par `basalte login`. Jamais en option.",
  "Les commandes mail, status, analytics et docs lisent d'abord BASALTE_MAIL_TOKEN, BASALTE_STATUS_TOKEN,",
  "BASALTE_ANALYTICS_TOKEN et BASALTE_DOCS_TOKEN. org et billing essaient chaque clé trouvée (--module : une seule).",
  "Projet : --project, sinon BASALTE_PROJECT, sinon le .basalte/project.json le plus proche (`basalte link`).",
].join("\n")

export function helpText() {
  const width = Math.max(...SECTIONS.flatMap(([, families]) => families.map(([family]) => family.length))) + 2
  return [
    `basalte ${VERSION} : la CLI de Basalte.`,
    "",
    "Utilisation : basalte <commande> [options]",
    "",
    ...SECTIONS.flatMap(([title, families]) => [
      `${title} :`,
      ...families
        .filter(([family]) => COMMANDS.some((command) => familyOf(command.name) === family))
        .map(([family, summary]) => `  ${family.padEnd(width)} ${summary}${verbsOf(family)}`),
      "",
    ]),
    "Options de toutes les commandes :",
    ...Object.entries(COMMON).map(([name, spec]) => `  --${name.padEnd(8)} ${spec.description}${spec.env ? ` (ou ${spec.env})` : ""}`),
    "  --version  affiche la version",
    "",
    KEY_HELP,
    "",
    "Codes de sortie :",
    ...EXIT_HELP.map(([code, meaning]) => `  ${code}  ${meaning}`),
    "",
    "Aide d'une famille : basalte mail contacts --help ; d'une commande : basalte <commande> --help",
  ].join("\n")
}

/**
 * Les commandes d'une famille (`basalte mail --help`, `basalte status monitors --help`), ou `undefined` si la ligne
 * nomme une commande ou rien de connu.
 * @param {string[]} argv
 */
export function familyCommands(argv) {
  /** @type {string[]} */
  const words = []
  for (const word of argv) {
    if (word.startsWith("-")) break
    words.push(word)
  }
  if (!words.length || COMMANDS.some((command) => command.name === words.slice(0, command.name.split(" ").length).join(" "))) return undefined
  const prefix = `${words.join(" ")} `
  const found = COMMANDS.filter((command) => command.name.startsWith(prefix))
  return found.length ? found : undefined
}

/** L'aide d'une famille. @param {ReturnType<typeof familyCommands> & {}} commands */
export function familyHelpText(commands) {
  const width = Math.max(...commands.map((command) => command.name.length + command.usageArgs().length)) + 2
  return [
    "Commandes :",
    ...commands.map((command) => `  ${`${command.name}${command.usageArgs()}`.padEnd(width)} ${command.summary}`),
    "",
    "Aide d'une commande : basalte <commande> --help",
  ].join("\n")
}

/** Tout ce que la CLI accepte, lisible par une machine. */
export function describeAll() {
  return {
    name: "basalte",
    version: VERSION,
    commands: COMMANDS.map((command) => command.describe()),
    exitCodes: EXIT_HELP.map(([code, meaning]) => ({ code, meaning })),
    env: ["BASALTE_TOKEN", "BASALTE_TOKEN_FILE", "BASALTE_MAIL_TOKEN", "BASALTE_STATUS_TOKEN", "BASALTE_ANALYTICS_TOKEN", "BASALTE_DOCS_TOKEN", "BASALTE_PROJECT", "BASALTE_API", "BASALTE_BRANCH", "BASALTE_DEBUG", "XDG_CONFIG_HOME", "NO_COLOR"],
  }
}
