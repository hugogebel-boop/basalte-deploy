// Lectures d'E-mails de la 0.10.0, sur l'exécutable, contre la fausse API : livraisons d'un webhook, compte du jour,
// clés ; texte et --json, 403 d'une clé d'envoi.

import assert from "node:assert/strict"
import { it } from "node:test"

import { assertFullKeyRemedy, commandCases } from "./helpers.js"

const json = (/** @type {Partial<Record<string, unknown>>} */ expected) => (/** @type {any} */ result) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, key)
}

/** @type {import("./helpers.js").Case[]} */
const CASES = [
  { args: ["mail", "webhooks", "deliveries", "wh_1"], path: "/api/v1/mail/webhooks/wh_1/deliveries", text: /^wd_1 +2026-11-30T09:00:00\.000Z +failed +email\.bounced +3 essais +HTTP 500 +Réponse 500\n$/, json: json({ next_cursor: "c2" }), usage: ["mail", "webhooks", "deliveries", "wh_1", "--limit"] },
  { args: ["mail", "account"], path: "/api/v1/mail/account", text: /^Marque +: Exemple\nAujourd'hui +: 120 e-mails envoyés sur 1000, reste 880\n[\s\S]*Demande de quota : en attente : 5000 par jour demandés\nEn pause +: campagnes\nValidation +: faite\nConservation +: corps 30 jours\n$/, json: json({ quota: { daily_limit: 1000, used_today: 120, max_daily_limit: 50000 } }), usage: ["mail", "account", "x"] },
  { args: ["mail", "keys", "list"], path: "/api/v1/mail/keys", text: /^mk_1 +hgdc_mail_…abcd +envoi +Site +envoi\.exemple\.ch +2026-11-30\n$/, json: json({ has_more: false }), usage: ["mail", "keys", "list", "x"] },
]

commandCases(CASES)

it("clé d'envoi : code 3, le remède demande une clé d'E-mails d'accès complet", async () => {
  await assertFullKeyRemedy([["webhooks", "deliveries", "wh_1"], ["account"], ["keys", "list"]])
})
