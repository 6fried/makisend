/**
 * The sender's display name: one name per SMTP configuration, sent as `Nom <adresse>`.
 *
 * ── What this file proves (written before the code) ──
 *  N1  A configuration with a name sends `Nom <adresse>`; a configuration without one
 *      sends the bare address, byte for byte what MakiSend sent before the name was
 *      stored. Both go through the real nodemailer composer, not a mock of it.
 *  N2  A name with accents and an apostrophe (« L'équipe Ludi Lyfe ») arrives RFC 2047
 *      encoded — ASCII on the wire, and decoding the header gives the name back exactly.
 *      A name long enough to fold stays readable too.
 *  N3  A name cannot open a second header: a line break in it is refused by the DTO and
 *      folded to a space by the sender, never written bare into `From`.
 *  N4  The dashboard reads the same composition (`senderLabel`).
 */
import { describe, expect, it } from "vitest";
import * as nodemailer from "nodemailer";
import { CreateSmtpConfigDto, UpdateSmtpConfigDto } from "@/smtp-config/smtp-config.dto";
import { nodemailerFrom, senderLabel, senderNameOf } from "@/send-email/sender";

const ADDRESS = "noreply@ludilyfe.sixfried.com";
const NAME = "L'équipe Ludi Lyfe";

/** The message nodemailer would put on the wire, as text. */
async function compose(from: string | { name: string; address: string }): Promise<string> {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const info = await transport.sendMail({ from, to: "dest@example.com", subject: "Sujet", text: "corps" });
  // `buffer: true` gives the message as a Buffer at runtime; nodemailer types it as a string.
  return String(info.message);
}

/** The `From` header with its folded continuation lines, nothing else. */
function fromHeader(raw: string): string {
  const lines = raw.split("\n");
  const start = lines.findIndex((line) => line.startsWith("From: "));
  const folded = [lines[start]];
  for (let i = start + 1; i < lines.length && /^[ \t]/.test(lines[i]); i++) folded.push(lines[i]);
  return folded.join("\n");
}

/** RFC 2047 Q-encoded words, decoded back to what the reader sees (the `From: ` label removed). */
function decodeWords(header: string): string {
  const decodeQ = (body: string) => {
    const bytes: number[] = [];
    for (let i = 0; i < body.length; i++) {
      if (body[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(body.slice(i + 1, i + 3))) {
        bytes.push(Number.parseInt(body.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        bytes.push(body.charCodeAt(i));
      }
    }
    return new TextDecoder().decode(Uint8Array.from(bytes));
  };
  return header
    .replace(/^From: /, "")
    .replace(/\r?\n[ \t]+/g, " ") // unfold
    .replace(/\?=[ \t]+=\?/g, "?==?") // whitespace between two encoded words is not content
    .replace(/_/g, " ") // Q-encoding writes a space as an underscore
    .replace(/=\?UTF-8\?Q\?([^?]*)\?=/gi, (_match, body: string) => decodeQ(body));
}

describe("N2 the From header nodemailer writes", () => {
  it("keeps the bare address when there is no name", async () => {
    const header = fromHeader(await compose(nodemailerFrom({ senderEmail: ADDRESS, senderName: null })));
    expect(header).toBe(`From: ${ADDRESS}`);
  });

  it("writes Nom <adresse>, ASCII-safe, and the name comes back whole", async () => {
    const header = fromHeader(await compose(nodemailerFrom({ senderEmail: ADDRESS, senderName: NAME })));

    // Accents never travel raw: the header is 7-bit, in RFC 2047 encoded words.
    expect(header).toMatch(/^From: =\?UTF-8\?Q\?/);
    expect(header).toMatch(new RegExp(`<${ADDRESS.replace(/\./g, "\\.")}>$`));
    expect(header).not.toMatch(/[^\x20-\x7e\n]/);
    // The apostrophe and the accent survive the round trip, address intact.
    expect(decodeWords(header)).toBe(`${NAME} <${ADDRESS}>`);
  });

  it("folds a long name on continuation lines that still decode to the same name", async () => {
    const long = "L'équipe Ludi Lyfe des jeux éducatifs pour les enfants de 6 à 18 ans et leurs parents";
    const header = fromHeader(await compose(nodemailerFrom({ senderEmail: ADDRESS, senderName: long })));

    expect(header.split("\n").length).toBeGreaterThan(1);
    for (const line of header.split("\n").slice(1)) expect(line).toMatch(/^[ \t]/);
    expect(decodeWords(header)).toBe(`${long} <${ADDRESS}>`);
  });

  it("keeps quotes and commas of a name inside the encoded word", async () => {
    const header = fromHeader(await compose(nodemailerFrom({ senderEmail: ADDRESS, senderName: 'Le "grand" équipé, n°1' })));
    expect(decodeWords(header)).toBe(`Le "grand" équipé, n°1 <${ADDRESS}>`);
  });
});

describe("N3 a name cannot open a second header", () => {
  it("the DTO refuses a line break in the name", () => {
    const base = {
      smtpHostname: "smtp.zoho.eu",
      smtpPort: 465,
      smtpSecurity: "tls" as const,
      smtpUsername: "u@x.co",
      smtpPassword: "p",
      senderEmail: ADDRESS,
    };

    const created = CreateSmtpConfigDto.safeParse({ ...base, senderName: "L'équipe\r\nBcc: evil@example.com" });
    expect(created.success).toBe(false);
    if (!created.success) {
      expect(created.error.issues[0]?.message).toMatch(/line break/);
    }

    const updated = UpdateSmtpConfigDto.safeParse({ senderName: "L'équipe\nBcc: evil@example.com" });
    expect(updated.success).toBe(false);
  });

  it("the sender folds any line break that slipped past the DTO to a space", () => {
    expect(senderNameOf({ senderEmail: ADDRESS, senderName: "  L'équipe\r\nBcc: evil@example.com  " })).toBe(
      "L'équipe Bcc: evil@example.com",
    );
  });

  it("the composed header carries one From line and no injected header", async () => {
    const raw = await compose(nodemailerFrom({ senderEmail: ADDRESS, senderName: senderNameOf({ senderEmail: ADDRESS, senderName: "L'équipe\r\nBcc: evil@example.com" }) }));
    expect(fromHeader(raw).split("\n").filter((line) => !/^[ \t]/.test(line))).toHaveLength(1);
    expect(raw).not.toMatch(/^Bcc: /m);
  });

  it("accepts a blank name, which is how the dashboard removes one", () => {
    const base = {
      smtpHostname: "smtp.zoho.eu",
      smtpPort: 465,
      smtpUsername: "u@x.co",
      smtpPassword: "p",
      senderEmail: ADDRESS,
    };
    expect(UpdateSmtpConfigDto.safeParse({ ...base, senderName: "" }).success).toBe(true);
    expect(CreateSmtpConfigDto.safeParse({ ...base, senderName: NAME }).success).toBe(true);
    expect(UpdateSmtpConfigDto.safeParse({ ...base, senderName: "n".repeat(129) }).success).toBe(false);
  });
});

describe("N4 what the dashboard shows", () => {
  it("reads `Nom <adresse>`, and the bare address when there is no name", () => {
    expect(senderLabel({ senderEmail: ADDRESS, senderName: NAME })).toBe(`${NAME} <${ADDRESS}>`);
    expect(senderLabel({ senderEmail: ADDRESS, senderName: "" })).toBe(ADDRESS);
    expect(senderLabel({ senderEmail: ADDRESS })).toBe(ADDRESS);
  });
});
