/**
 * The `From` of a message, built from the SMTP configuration that sends it.
 *
 * The display name belongs to the configuration, not to the message: one
 * MakiSend instance serves several products, each with its own configuration,
 * and each product is named after itself (« L'équipe Ludi Lyfe » <noreply@…>).
 * One rule, applied everywhere so no sender forgets it:
 *
 * - no name (or a blank one) → the bare address, byte for byte the header
 *   MakiSend sent before the name existed;
 * - a name → an address *object*, never a pre-formatted "Name <address>"
 *   string, so nodemailer (SMTP) and the `send_email` binding (Cloudflare)
 *   do their own quoting and RFC 2047 encoding of accents.
 */

/** The parts of a configuration a `From` header is built from. */
export interface SenderIdentity {
  senderEmail: string;
  /** Optional display name; absent, null or blank means "no name". */
  senderName?: string | null;
}

/**
 * The name as it may enter a header: trimmed, with any line break folded to a
 * space (a newline in a header value would open a second header). `null` when
 * the configuration carries none.
 */
export function senderNameOf(identity: SenderIdentity): string | null {
  const name = (identity.senderName ?? "").replace(/[\r\n]+/g, " ").trim();
  return name.length > 0 ? name : null;
}

/** `From` for nodemailer: `{ name, address }`, or the bare address. */
export function nodemailerFrom(identity: SenderIdentity): string | { name: string; address: string } {
  const name = senderNameOf(identity);
  return name ? { name, address: identity.senderEmail } : identity.senderEmail;
}

/** `From` for the Worker `send_email` binding, whose address objects are `{ name, email }`. */
export function cloudflareFrom(identity: SenderIdentity): string | { name: string; email: string } {
  const name = senderNameOf(identity);
  return name ? { name, email: identity.senderEmail } : identity.senderEmail;
}

/** Read by a person (dashboard, test send): `Nom <adresse>`, or the bare address. */
export function senderLabel(identity: SenderIdentity): string {
  const name = senderNameOf(identity);
  return name ? `${name} <${identity.senderEmail}>` : identity.senderEmail;
}
