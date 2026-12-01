// Le lecteur CSV de `mail contacts import` (RFC 4180) : guillemets, virgules et sauts de ligne dedans, BOM, CRLF,
// ligne de départ de chaque enregistrement, erreurs d'usage.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { parseCsv } from "../src/csv.js"

const cells = (/** @type {string} */ text) => parseCsv(text).map((r) => r.cells)

describe("parseCsv", () => {
  it("champs simples, LF, CRLF ou CR, dernière ligne avec ou sans fin de ligne", () => {
    const expected = [["email", "first_name"], ["a@x.ch", "Anne"]]
    for (const text of ["email,first_name\na@x.ch,Anne\n", "email,first_name\r\na@x.ch,Anne\r\n", "email,first_name\ra@x.ch,Anne", "email,first_name\na@x.ch,Anne"])
      assert.deepEqual(cells(text), expected, JSON.stringify(text))
  })

  it("guillemets : virgule, saut de ligne (LF et CRLF) et guillemet doublé à l'intérieur", () => {
    assert.deepEqual(cells('email,note\r\na@x.ch,"Martin, Anne"\r\nb@x.ch,"deux\r\nlignes"\nc@x.ch,"dit ""bonjour"""\n'), [
      ["email", "note"],
      ["a@x.ch", "Martin, Anne"],
      ["b@x.ch", "deux\r\nlignes"],
      ["c@x.ch", 'dit "bonjour"'],
    ])
  })

  it("BOM retiré, cellules vides gardées, lignes vides sautées", () => {
    assert.deepEqual(cells("\uFEFFemail,ville\n\na@x.ch,\n,Lausanne\n\n"), [["email", "ville"], ["a@x.ch", ""], ["", "Lausanne"]])
  })

  it("ligne de départ de chaque enregistrement, sauts de ligne entre guillemets comptés", () => {
    const lines = parseCsv('email,note\na@x.ch,"un\ndeux\r\ntrois"\n\nb@x.ch,x\n').map((r) => r.line)
    assert.deepEqual(lines, [1, 2, 6])
  })

  it("point-virgule quand l'en-tête n'a aucune virgule (export d'Excel en Suisse)", () => {
    assert.deepEqual(cells('email;note\na@x.ch;"1,5"\n'), [["email", "note"], ["a@x.ch", "1,5"]])
    assert.deepEqual(cells('email,"a;b"\nx,y\n'), [["email", "a;b"], ["x", "y"]])
  })

  it("guillemet jamais fermé ou texte après un guillemet fermant : erreur d'usage avec la ligne", () => {
    assert.throws(() => parseCsv('email\n"a@x.ch\n'), (/** @type {any} */ e) => e.code === "usage" && /ligne 2/.test(e.message))
    assert.throws(() => parseCsv('email,n\na@x.ch,"x"y\n'), (/** @type {any} */ e) => e.code === "usage" && /ligne 2/.test(e.message))
  })
})
