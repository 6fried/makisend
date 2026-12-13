/**
 * The sender line the dashboard shows, and the words it shows it with.
 *
 * The server composes `Nom <adresse>` in the `From` header; the dashboard must read the same
 * thing, or a configuration would look like it has no name while its mail carries one.
 */
import { describe, expect, it } from "vitest"
import { senderLabel } from "../src/lib/smtp-form"
import fr from "../src/i18n/fr/smtp"
import en from "../src/i18n/en/smtp"

const ADDRESS = "noreply@ludilyfe.sixfried.com"

describe("senderLabel", () => {
  it("reads `Nom <adresse>` when the configuration carries a name", () => {
    expect(senderLabel({ senderEmail: ADDRESS, senderName: "L'équipe Ludi Lyfe" })).toBe(
      `L'équipe Ludi Lyfe <${ADDRESS}>`,
    )
  })

  it("reads the bare address with no name, an empty name or a blank one", () => {
    expect(senderLabel({ senderEmail: ADDRESS })).toBe(ADDRESS)
    expect(senderLabel({ senderEmail: ADDRESS, senderName: null })).toBe(ADDRESS)
    expect(senderLabel({ senderEmail: ADDRESS, senderName: "" })).toBe(ADDRESS)
    expect(senderLabel({ senderEmail: ADDRESS, senderName: "   " })).toBe(ADDRESS)
  })

  it("never shows a name on two lines", () => {
    expect(senderLabel({ senderEmail: ADDRESS, senderName: "L'équipe\r\nBcc: evil@example.com" })).toBe(
      `L'équipe Bcc: evil@example.com <${ADDRESS}>`,
    )
  })
})

describe("the sender name field's words", () => {
  it("exists in both languages", () => {
    for (const key of ["smtp.senderName", "smtp.senderNameHelp", "smtp.senderNamePlaceholder"] as const) {
      expect(fr[key], `fr ${key}`).toBeTruthy()
      expect(en[key], `en ${key}`).toBeTruthy()
    }
  })
})
