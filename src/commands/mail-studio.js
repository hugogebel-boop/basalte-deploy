// Derniers gestes de la console d'E-mails (routes : `convex/mail/api.ts` du module `id`, fonctions `keyApiTemplates.ts`,
// `keyApiBrand.ts`, `keyApiDomains.ts`, `keyApiAccount.ts`, `keyApiAdmin.ts`) : écriture des modèles, marque et
// médiathèque, statut d'un contact, projet d'un domaine, conservation et demande de hausse ; puis la console de
// l'équipe HGDC (`mail admin`, jeton personnel d'un compte de l'équipe seulement). Clé d'accès complet. Déposer une
// image reste à la console : il passe par le navigateur.

import { DeleteCommand, FULL_KEY, idArg } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { clearable, defined, HTML_FILE, htmlOf, intOf } from "../options.js"
import { GestureCommand, idOf, StaffGestureCommand } from "./gesture.js"

/** @typedef {import("../command.js").Context} Context @typedef {import("../command.js").Values} Values */

const mail = FULL_KEY.mail

// --- Modèles ---

const TEMPLATE_ID = idArg("identifiant du modèle (`basalte mail templates list`)")

const TEMPLATE_FIELDS = /** @type {Record<string, import("../command.js").OptionSpec>} */ ({
  name: { type: "string", description: "nom du modèle" },
  subject: { type: "string", description: "objet ; des variables {{prenom}} sont permises" },
  "preview-text": { type: "string", description: "texte d'aperçu, montré après l'objet" },
  from: { type: "string", description: "expéditeur, d'un domaine vérifié" },
  "reply-to": { type: "string", description: "adresse de réponse" },
  html: { type: "string", description: "corps en HTML" },
  "html-file": HTML_FILE,
  text: { type: "string", description: "corps en texte brut" },
})

/** Les champs du modèle, aux noms de l'API ; seulement les options données. @param {Context} ctx @param {Values} values */
const templateBody = (ctx, values) =>
  defined({
    name: stringOf(values.name),
    subject: stringOf(values.subject),
    preview_text: stringOf(values["preview-text"]),
    from: stringOf(values.from),
    reply_to: stringOf(values["reply-to"]),
    html: htmlOf(ctx.cwd, values),
    text: stringOf(values.text),
  })

const templatesCreate = () =>
  new GestureCommand("mail", {
    name: "mail templates create",
    summary: "Crée un modèle : depuis le contenu donné, ou en copiant un modèle ou une campagne ; écrit son identifiant (POST /api/v1/mail/templates).",
    options: {
      ...TEMPLATE_FIELDS,
      "from-template": { type: "string", description: "modèle à copier (identifiant)" },
      "from-broadcast": { type: "string", description: "campagne à copier (identifiant)" },
    },
    examples: ['basalte mail templates create --name Bienvenue --subject "Bonjour {{prenom}}" --html-file bienvenue.html', "basalte mail templates create --from-template <modèle> --json"],
    method: "POST",
    path: () => "/templates",
    body: (ctx, values) => ({
      ...templateBody(ctx, values),
      ...defined({ from_template_id: stringOf(values["from-template"]), from_broadcast_id: stringOf(values["from-broadcast"]) }),
    }),
    remedy: mail,
    show: (ctx, answer) => ctx.output.result(answer, answer.id),
  })

const templatesUpdate = () =>
  new GestureCommand("mail", {
    name: "mail templates update",
    summary: "Change un modèle ; une option absente garde sa valeur (PATCH /api/v1/mail/templates/{id}).",
    args: TEMPLATE_ID,
    options: TEMPLATE_FIELDS,
    examples: ['basalte mail templates update <id> --subject "Bienvenue chez nous"', "basalte mail templates update <id> --html-file bienvenue.html --json"],
    method: "PATCH",
    path: (values) => `/templates/${idOf(values)}`,
    body: templateBody,
    changes: true,
    remedy: mail,
    show: (ctx, answer) => ctx.output.done(answer, `${answer.id} mis à jour.`),
  })

const templatesRemove = () =>
  new DeleteCommand("mail", { name: "mail templates remove", path: "/templates", what: "le modèle", list: "mail templates list", remedy: mail })

// --- Marque et médiathèque ---

const brandsGet = () =>
  new GestureCommand("mail", {
    name: "mail brands get",
    summary: "Montre la marque des e-mails : nom, site, couleurs, police, logo, ton, adresse (GET /api/v1/mail/brand).",
    examples: ["basalte mail brands get", "basalte mail brands get --json"],
    method: "GET",
    path: () => "/brand",
    remedy: mail,
    show: (ctx, b) =>
      ctx.output.fields(b, [
        ["Nom", b.name],
        ["Site", b.website],
        ["Description", b.description],
        ["Logo", b.logo],
        ["Couleurs", `${b.colors.primary} sur ${b.colors.background}, texte ${b.colors.text}${b.colors.accent ? `, accent ${b.colors.accent}` : ""}`],
        ["Police", b.font],
        ["Ton", b.voice],
        ["Adresse", b.address],
        ["Réglée", b.configured ? "oui" : "non"],
      ]),
  })

const COLORS = ["primary", "background", "text"]

/** Les couleurs, les trois ensemble (et l'accent), comme la console ; `undefined` sans aucune. @param {Values} values */
function colorsOf(values) {
  const given = COLORS.filter((name) => values[name] !== undefined)
  if (!given.length && values.accent === undefined) return undefined
  if (given.length !== COLORS.length) throw usageError("Les couleurs vont ensemble : donne --primary, --background et --text.")
  return defined({ primary: stringOf(values.primary), background: stringOf(values.background), text: stringOf(values.text), accent: clearable(values, "accent") })
}

const brandsSet = () =>
  new GestureCommand("mail", {
    name: "mail brands set",
    summary: 'Change la marque des e-mails ; une option absente garde sa valeur, "" efface un texte (PUT /api/v1/mail/brand).',
    options: {
      name: { type: "string", description: "nom affiché" },
      website: { type: "string", description: 'adresse du site ; "" l\'efface' },
      description: { type: "string", description: 'description ; "" l\'efface' },
      voice: { type: "string", description: 'ton des e-mails ; "" l\'efface' },
      address: { type: "string", description: 'adresse postale ; "" l\'efface' },
      font: { type: "string", description: "system, helvetica, georgia, trebuchet, verdana ou mono" },
      primary: { type: "string", description: "couleur principale (#rrggbb), avec --background et --text" },
      background: { type: "string", description: "couleur du fond (#rrggbb)" },
      text: { type: "string", description: "couleur du texte (#rrggbb)" },
      accent: { type: "string", description: 'couleur d\'accent (#rrggbb) ; "" l\'efface' },
      logo: { type: "string", description: "image de la médiathèque à prendre pour logo (`basalte mail assets list`)" },
      "no-logo": { type: "boolean", description: "retire le logo" },
    },
    examples: ['basalte mail brands set --name "Atelier Acme" --font georgia', "basalte mail brands set --logo <image> --primary '#c00000' --background '#ffffff' --text '#111111' --json"],
    method: "PUT",
    path: () => "/brand",
    body: (_ctx, values) => {
      if (values.logo !== undefined && values["no-logo"]) throw usageError("Donne --logo ou --no-logo, pas les deux.")
      return defined({
        name: stringOf(values.name),
        website: clearable(values, "website"),
        description: clearable(values, "description"),
        voice: clearable(values, "voice"),
        address: clearable(values, "address"),
        font: stringOf(values.font),
        colors: colorsOf(values),
        logo_asset_id: values["no-logo"] ? null : stringOf(values.logo),
      })
    },
    changes: true,
    remedy: mail,
    show: (ctx, answer) => ctx.output.done(answer, "Marque enregistrée."),
  })

/** Un poids lisible. @param {number} bytes */
const sizeOf = (bytes) => (bytes < 1024 ? `${bytes} o` : bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} Ko` : `${(bytes / 1024 ** 2).toFixed(1)} Mo`)

const assetsList = () =>
  new GestureCommand("mail", {
    name: "mail assets list",
    summary: "Liste les 60 images les plus récentes de la médiathèque, avec leur adresse publique (GET /api/v1/mail/assets).",
    examples: ["basalte mail assets list", "basalte mail assets list --json"],
    method: "GET",
    path: () => "/assets",
    remedy: mail,
    show: (ctx, page) =>
      ctx.output.list(
        page,
        page.data.map((/** @type {{ id: string, name: string, size: number, url: string }} */ a) => [a.id, sizeOf(a.size), a.name, a.url]),
        "",
      ),
  })

const assetsRemove = () =>
  new DeleteCommand("mail", {
    name: "mail assets remove",
    path: "/assets",
    what: "l'image (les e-mails déjà partis et une marque qui l'affichent la perdent aussi)",
    list: "mail assets list",
    remedy: mail,
  })

// --- Contact, domaine, réglages ---

const contactsStatus = () =>
  new GestureCommand("mail", {
    name: "mail contacts status",
    summary:
      "Abonne ou désabonne un contact à la main, comme la console ; une adresse qui a rejeté nos e-mails ne se réabonne pas (PATCH /api/v1/mail/contacts/{id}).",
    args: [
      { name: "id", description: "identifiant ou adresse du contact" },
      { name: "statut", description: "subscribed ou unsubscribed" },
    ],
    examples: ["basalte mail contacts status client@exemple.ch unsubscribed", "basalte mail contacts status <id> subscribed --json"],
    method: "PATCH",
    path: (values) => `/contacts/${idOf(values)}`,
    body: (_ctx, values) => {
      const status = stringOf(values.statut)
      if (status !== "subscribed" && status !== "unsubscribed") throw usageError(`Le statut attend subscribed ou unsubscribed (reçu : ${status}).`)
      return { unsubscribed: status === "unsubscribed" }
    },
    show: (ctx, answer, values) => ctx.output.done(answer, `${values.id} : ${values.statut === "unsubscribed" ? "désabonné" : "abonné"}.`),
  })

const domainsProject = () =>
  new GestureCommand("mail", {
    name: "mail domains project",
    summary: "Relie un domaine d'envoi à un projet de Basalte où E-mails est activé, ou retire le lien (PUT /api/v1/mail/domains/{id}/project).",
    args: idArg("identifiant ou nom du domaine (`basalte mail domains list`)"),
    options: {
      project: { type: "string", description: "identifiant du projet (`basalte org projects`)" },
      none: { type: "boolean", description: "retire le lien au projet" },
    },
    examples: ["basalte mail domains project exemple.ch --project <projet>", "basalte mail domains project exemple.ch --none --json"],
    method: "PUT",
    path: (values) => `/domains/${idOf(values)}/project`,
    body: (_ctx, values) => {
      const project = stringOf(values.project)
      if ((project === undefined) === !values.none) throw usageError("Donne --project <id> ou --none, l'un des deux.")
      return { project_id: project ?? null }
    },
    remedy: mail,
    show: (ctx, answer) => ctx.output.done(answer, answer.project_id ? `${answer.name} relié au projet ${answer.project_id}.` : `${answer.name} n'est plus relié à un projet.`),
  })

const settingsRetention = () =>
  new GestureCommand("mail", {
    name: "mail settings retention",
    summary: "Règle combien de temps les contenus des e-mails et les réponses de formulaire sont gardés ; admins (PUT /api/v1/mail/account/retention).",
    options: {
      "body-days": { type: "string", description: "contenu des e-mails : 7, 30 ou 90 jours (obligatoire)" },
      "response-days": { type: "string", description: "réponses de formulaire : 30, 90, 365 jours ou never (obligatoire)" },
    },
    examples: ["basalte mail settings retention --body-days 30 --response-days 365", "basalte mail settings retention --body-days 7 --response-days never --json"],
    method: "PUT",
    path: () => "/account/retention",
    body: (_ctx, values) => {
      const body = intOf(values, "body-days")
      const responses = stringOf(values["response-days"])
      if (body === undefined || responses === undefined) throw usageError("Donne --body-days et --response-days.")
      return { body_days: body, response_days: responses === "never" ? null : Number(responses) }
    },
    remedy: mail,
    show: (ctx, answer) => ctx.output.done(answer, "Conservation enregistrée."),
  })

const settingsQuota = () =>
  new GestureCommand("mail", {
    name: "mail settings quota-request",
    summary: "Demande à HGDC une limite d'envoi du jour plus haute, avec ton besoin ; la demande remplace celle encore ouverte (POST /api/v1/mail/account/quota-request).",
    options: {
      requested: { type: "string", description: "limite voulue, en e-mails par jour (obligatoire)" },
      reason: { type: "string", description: "ton besoin en une ou deux phrases, 20 caractères au moins (obligatoire)" },
    },
    examples: ['basalte mail settings quota-request --requested 5000 --reason "Lettre mensuelle à nos 4 000 clients."'],
    method: "POST",
    path: () => "/account/quota-request",
    body: (_ctx, values) => {
      const requested = intOf(values, "requested")
      const reason = stringOf(values.reason)
      if (requested === undefined || !reason) throw usageError("Donne --requested et --reason.")
      return { requested, reason }
    },
    remedy: mail,
    show: (ctx, answer) => ctx.output.done(answer, "Demande envoyée à HGDC : la réponse arrive par e-mail."),
  })

// --- Console de l'équipe HGDC ---

const ADMIN = "/api/v1/mail/admin"
const STREAMS = ["transactional", "marketing"]

/** @param {Omit<import("./gesture.js").GestureSpec, "method" | "examples"> & { examples?: string[] }} spec */
const admin = (spec) =>
  new StaffGestureCommand(ADMIN, {
    method: "POST",
    examples: [`basalte ${spec.name} --org <organisation>`],
    ...spec,
  })

const adminSuspend = () =>
  admin({
    name: "mail admin suspend",
    summary: "Suspend tous les envois de l'organisation, avec la raison montrée aux responsables. Équipe HGDC seulement (POST /api/v1/mail/admin/suspend).",
    options: { reason: { type: "string", description: "raison montrée aux responsables (obligatoire)" } },
    examples: ['basalte mail admin suspend --org kfisa --reason "Plaintes répétées"'],
    path: () => "/suspend",
    body: (_ctx, values) => {
      const reason = stringOf(values.reason)
      if (!reason?.trim()) throw usageError("Donne la raison : --reason.")
      return { reason }
    },
    question: () => "Suspendre tous les envois de cette organisation ?",
    show: (ctx, answer) => ctx.output.done(answer, "Envois suspendus."),
  })

const adminResume = () =>
  admin({
    name: "mail admin resume",
    summary: "Lève la suspension des envois de l'organisation. Équipe HGDC seulement (POST /api/v1/mail/admin/resume).",
    path: () => "/resume",
    show: (ctx, answer) => ctx.output.done(answer, "Suspension levée."),
  })

const adminResumeStream = () =>
  admin({
    name: "mail admin resume-stream",
    summary: "Reprend un flux en pause (envois de l'API ou campagnes) ; sa réputation repart de maintenant. Équipe HGDC seulement (POST /api/v1/mail/admin/streams/{flux}/resume).",
    args: [{ name: "flux", description: "transactional (envois de l'API) ou marketing (campagnes)" }],
    examples: ["basalte mail admin resume-stream marketing --org kfisa"],
    path: (values) => {
      const stream = stringOf(values.flux) ?? ""
      if (!STREAMS.includes(stream)) throw usageError(`Le flux attend ${STREAMS.join(" ou ")} (reçu : ${stream}).`)
      return `/streams/${stream}/resume`
    },
    show: (ctx, answer, values) => ctx.output.done(answer, `Flux ${values.flux} repris.`),
  })

const adminApprove = () =>
  admin({
    name: "mail admin approve",
    summary: "Valide l'organisation : ses envois réels partent au-delà de ses membres ; les responsables sont avertis. Équipe HGDC seulement (POST /api/v1/mail/admin/approve).",
    path: () => "/approve",
    show: (ctx, answer) => ctx.output.done(answer, "Organisation validée."),
  })

const adminDecide = () =>
  admin({
    name: "mail admin decide-quota",
    summary:
      "Décide de la demande de hausse ouverte de l'organisation : --granted accorde (le montant demandé ou un autre), --refuse refuse avec --note ; la personne est avertie. Équipe HGDC seulement (POST /api/v1/mail/admin/quota-request/decide).",
    options: {
      granted: { type: "string", description: "limite accordée, en e-mails par jour" },
      refuse: { type: "boolean", description: "refuse la demande (--note obligatoire)" },
      note: { type: "string", description: "note lue par la personne ; obligatoire pour un refus" },
    },
    examples: ["basalte mail admin decide-quota --org kfisa --granted 5000", 'basalte mail admin decide-quota --org kfisa --refuse --note "Envoie d\'abord une campagne à 1 000."'],
    path: () => "/quota-request/decide",
    body: (_ctx, values) => {
      const granted = intOf(values, "granted")
      if ((granted === undefined) === !values.refuse) throw usageError("Donne --granted <limite> ou --refuse, l'un des deux.")
      if (values.refuse && !stringOf(values.note)?.trim()) throw usageError("Un refus dit pourquoi : --note.")
      return defined({ granted, note: stringOf(values.note) })
    },
    show: (ctx, answer) =>
      ctx.output.done(answer, answer.quota_request?.status === "approved" ? `Hausse accordée : ${answer.quota.daily_limit} par jour.` : "Demande refusée."),
  })

/** Les commandes, rangées dans leur famille par le registre. */
export const mailStudio = {
  templatesCreate,
  templatesUpdate,
  templatesRemove,
  brandsGet,
  brandsSet,
  assetsList,
  assetsRemove,
  contactsStatus,
  domainsProject,
  settingsRetention,
  settingsQuota,
  admin: () => [adminSuspend(), adminResume(), adminResumeStream(), adminApprove(), adminDecide()],
}
