// Derniers gestes de la console de Surveillance (routes : `convex/status/api.ts` du module `id`, fonctions
// `keyTools.ts`, `keyMonitorProject.ts`, `keyInboundTest.ts`, `keyPageTools.ts`) : rappels et nouvelle confirmation
// d'un canal, essai d'une alerte entrante, projet d'un moniteur, e-mail d'essai d'une page. Tous en « Écriture »,
// comme la console. L'essai d'une alerte et l'e-mail d'essai partent pour de vrai : ils ne se rejouent qu'après un 429.

import { idArg } from "../api-command.js"
import { stringOf } from "../command.js"
import { usageError } from "../errors.js"
import { intOf } from "../options.js"
import { GestureCommand, idOf, said } from "./gesture.js"

/** @typedef {import("../command.js").Values} Values */

const REMINDERS = [0, 1, 2, 3, 6, 12, 24]
const KINDS = ["incident", "maintenance"]
const STATUSES = "investigating, identified, monitoring, resolved (incident) ; scheduled, in_progress, verifying, completed (maintenance)"

/** `--project <id>` ou `--none`, l'un des deux. @param {Values} values */
function projectOf(values) {
  const project = stringOf(values.project)
  if ((project === undefined) === !values.none) throw usageError("Donne --project <id> ou --none, l'un des deux.")
  return project ?? null
}

const PROJECT_OPTIONS = /** @type {const} */ ({
  project: { type: "string", description: "identifiant du projet de Basalte (`basalte org projects`), où Surveillance est activée" },
  none: { type: "boolean", description: "retire le lien au projet" },
})

const channelsReminder = () =>
  new GestureCommand("status", {
    name: "status channels reminder",
    summary: "Règle les rappels d'un canal pendant une panne qui dure, en heures ; 0 : aucun (PUT /api/v1/status/channels/{id}/reminder).",
    args: idArg("identifiant du canal (`basalte status channels list`)"),
    options: { hours: { type: "string", description: `${REMINDERS.join(", ")} (obligatoire)` } },
    examples: ["basalte status channels reminder <id> --hours 6", "basalte status channels reminder <id> --hours 0 --json"],
    method: "PUT",
    path: (values) => `/channels/${idOf(values)}/reminder`,
    body: (_ctx, values) => {
      const hours = intOf(values, "hours")
      if (hours === undefined || !REMINDERS.includes(hours)) throw usageError(`--hours attend ${REMINDERS.join(", ")}.`)
      return { hours }
    },
    show: (ctx, answer) => said(ctx, answer, "Rappels réglés."),
  })

const channelsResend = () =>
  new GestureCommand("status", {
    name: "status channels resend",
    summary: "Renvoie le lien de confirmation à un destinataire e-mail qui n'a pas encore confirmé (POST /api/v1/status/channels/{id}/verification).",
    args: idArg("identifiant du canal e-mail en attente (`basalte status channels list`)"),
    examples: ["basalte status channels resend <id>", "basalte status channels resend <id> --json"],
    method: "POST",
    path: (values) => `/channels/${idOf(values)}/verification`,
    show: (ctx, answer) => said(ctx, answer, "Lien de confirmation renvoyé."),
  })

const inboundTest = () =>
  new GestureCommand("status", {
    name: "status inbound test",
    summary:
      "Envoie un message d'essai, signé si besoin, à l'adresse d'une alerte entrante encore en essai, et écrit ce qu'elle a répondu (POST /api/v1/status/inbound/{id}/test).",
    args: idArg("identifiant de l'alerte entrante (`basalte status inbound list`)"),
    options: { "hook-url": { type: "string", description: "adresse du moniteur, rendue à la création ou à la rotation (obligatoire)" } },
    examples: ["basalte status inbound test <id> --hook-url https://actions.status.hgdc.ch/hooks/…", "basalte status inbound test <id> --hook-url <adresse> --json"],
    method: "POST",
    path: (values) => `/inbound/${idOf(values)}/test`,
    body: (_ctx, values) => {
      const hook = stringOf(values["hook-url"])
      if (!hook) throw usageError("Donne l'adresse du moniteur : --hook-url.")
      return { hook_url: hook }
    },
    show: (ctx, answer) => ctx.output.result(answer, `HTTP ${answer.status}${answer.text ? ` : ${answer.text}` : ""}`),
  })

const monitorsProject = () =>
  new GestureCommand("status", {
    name: "status monitors project",
    summary: "Relie un moniteur à un projet de Basalte, ou retire le lien (PUT /api/v1/status/monitors/{id}/project).",
    args: idArg("identifiant du moniteur (`basalte status monitors list`)"),
    options: PROJECT_OPTIONS,
    examples: ["basalte status monitors project <id> --project <projet>", "basalte status monitors project <id> --none --json"],
    method: "PUT",
    path: (values) => `/monitors/${idOf(values)}/project`,
    body: (_ctx, values) => ({ core_project_id: projectOf(values) }),
    show: (ctx, answer) => said(ctx, answer, "Moniteur relié."),
  })

const pagesTestEmail = () =>
  new GestureCommand("status", {
    name: "status pages test-email",
    summary:
      "T'envoie l'e-mail aux abonnés d'une page tel qu'il part, avec l'exemple choisi, à l'adresse de ton compte seulement (POST /api/v1/status/pages/{id}/test-email).",
    args: idArg("identifiant de la page (`basalte status pages list`)"),
    options: {
      kind: { type: "string", description: "incident ou maintenance (obligatoire)" },
      status: { type: "string", description: `statut de l'exemple : ${STATUSES} (obligatoire)` },
    },
    examples: ["basalte status pages test-email <id> --kind incident --status resolved", "basalte status pages test-email <id> --kind maintenance --status scheduled --json"],
    method: "POST",
    path: (values) => `/pages/${idOf(values)}/test-email`,
    body: (_ctx, values) => {
      const kind = stringOf(values.kind)
      const status = stringOf(values.status)
      if (!kind || !KINDS.includes(kind)) throw usageError("--kind attend incident ou maintenance.")
      if (!status) throw usageError(`Donne le statut de l'exemple : --status (${STATUSES}).`)
      return { kind, status }
    },
    show: (ctx, answer) => said(ctx, answer, "E-mail d'essai envoyé."),
  })

/** Les commandes, rangées dans leur famille par le registre. */
export const statusTools = {
  channelsReminder,
  channelsResend,
  inboundTest,
  monitorsProject,
  pagesTestEmail,
}
