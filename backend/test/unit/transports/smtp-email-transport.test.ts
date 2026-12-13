import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockCreateSmtpTransport, mockSendMail, mockClose } = vi.hoisted(() => ({
  mockCreateSmtpTransport: vi.fn(),
  mockSendMail: vi.fn(),
  mockClose: vi.fn(),
}));

vi.mock("@/smtp-config/smtp-connection", () => ({
  createSmtpTransport: mockCreateSmtpTransport,
}));

import { SmtpEmailTransport } from "@/transports";

const config = {
  smtpHostName: "smtp.example.com",
  smtpPort: 587,
  smtpSecurity: "starttls" as const,
  smtpUsername: "user@example.com",
  smtpPassword: "secret",
  senderEmail: "sender@example.com",
};

const email = {
  to: "dest@example.com",
  subject: "Subject",
  text: "Plain text",
  html: "<p>HTML</p>",
};

describe("SmtpEmailTransport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateSmtpTransport.mockReturnValue({
      sendMail: mockSendMail,
      close: mockClose,
    });
    mockSendMail.mockResolvedValue({ messageId: "<message@example.com>" });
  });

  it("builds the transport from the configuration's own SMTP settings", () => {
    new SmtpEmailTransport(config);
    expect(mockCreateSmtpTransport).toHaveBeenCalledWith(config);
  });

  it("sends with the configured sender and returns the provider message id", async () => {
    const transport = new SmtpEmailTransport(config);

    await expect(transport.send(email)).resolves.toEqual({
      messageId: "<message@example.com>",
    });
    expect(mockSendMail).toHaveBeenCalledWith({
      from: config.senderEmail,
      to: email.to,
      subject: email.subject,
      text: email.text,
      html: email.html,
    });
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("forwards copies and the reply address as nodemailer addresses", async () => {
    const transport = new SmtpEmailTransport(config);

    await transport.send({
      ...email,
      cc: [{ email: "cc@example.com" }],
      bcc: [{ email: "bcc@example.com", name: "Archive" }],
      replyTo: [{ email: "support@example.com", name: "Support" }],
    });

    // { name, address } objects, not pre-formatted strings: nodemailer quotes the headers.
    expect(mockSendMail).toHaveBeenCalledWith({
      from: config.senderEmail,
      to: email.to,
      cc: [{ name: "", address: "cc@example.com" }],
      bcc: [{ name: "Archive", address: "bcc@example.com" }],
      replyTo: [{ name: "Support", address: "support@example.com" }],
      subject: email.subject,
      text: email.text,
      html: email.html,
    });
  });

  it("sends the bare address when the configuration has no display name", async () => {
    const transport = new SmtpEmailTransport({ ...config, senderName: null });

    await transport.send(email);

    // Not "sender@example.com" formatted, not an empty-name object: exactly the old header.
    expect(mockSendMail.mock.calls[0][0].from).toBe(config.senderEmail);
  });

  it("sends `Nom <adresse>` when the configuration carries a name", async () => {
    const transport = new SmtpEmailTransport({ ...config, senderName: "L'équipe Ludi Lyfe" });

    await transport.send(email);

    // An object, so nodemailer quotes and RFC 2047-encodes the accented name itself.
    expect(mockSendMail.mock.calls[0][0].from).toEqual({
      name: "L'équipe Ludi Lyfe",
      address: config.senderEmail,
    });
  });

  it("keeps the bare address when the stored name is only whitespace", async () => {
    const transport = new SmtpEmailTransport({ ...config, senderName: "   " });

    await transport.send(email);

    expect(mockSendMail.mock.calls[0][0].from).toBe(config.senderEmail);
  });

  it("closes the transport when the send fails, so workerd does not hang", async () => {
    mockSendMail.mockRejectedValue(new Error("SMTP down"));
    const transport = new SmtpEmailTransport(config);

    await expect(transport.send(email)).rejects.toThrow("SMTP down");
    expect(mockClose).toHaveBeenCalledTimes(1);
  });
});
