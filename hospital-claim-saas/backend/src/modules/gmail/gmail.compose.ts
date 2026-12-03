import { randomBytes } from "crypto";

const spacedId = /(?<![\d-])[2-9]\d{3}([ -])\d{4}\1\d{4}(?![\d-])/g;

export function maskedId(uhid: string): string {
  const digits = uhid.replace(/\D/g, "");
  return digits.length === 12 ? `XXXX XXXX ${digits.slice(-4)}` : uhid;
}

/** Hides government ID numbers in outgoing text, leaving only the last four digits. */
export function maskIds(text: string, uhid?: string): string {
  let result = text;
  const digits = uhid?.replace(/\D/g, "") ?? "";
  if (digits.length === 12) {
    result = result.replace(new RegExp(digits.split("").join("[\\s-]?"), "g"), maskedId(digits));
  }
  return result.replace(spacedId, (match) => `XXXX XXXX ${match.slice(-4)}`);
}

const oneLine = (value: string): string => value.replace(/[\r\n\t]+/g, " ").trim();

const encodeHeader = (value: string): string => {
  const text = oneLine(value);
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
};

const wrap = (value: Buffer): string => value.toString("base64").replace(/.{76}/g, "$&\r\n");

export interface MailContent {
  from: string;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  attachments: Array<{ name: string; mimeType: string; content: Buffer }>;
}

export function buildRawMail(mail: MailContent): string {
  const boundary = `pulsetrack-${randomBytes(12).toString("hex")}`;
  const lines = [
    `From: ${oneLine(mail.from)}`,
    `To: ${oneLine(mail.to)}`,
    `Subject: ${encodeHeader(mail.subject)}`,
    ...(mail.inReplyTo ? [`In-Reply-To: ${oneLine(mail.inReplyTo)}`, `References: ${oneLine(mail.inReplyTo)}`] : []),
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(Buffer.from(mail.body, "utf8")),
  ];
  for (const attachment of mail.attachments) {
    const name = oneLine(attachment.name).replace(/["\\]/g, "'");
    const ascii = name.replace(/[^\x20-\x7e]/g, "_");
    lines.push(
      `--${boundary}`,
      `Content-Type: ${oneLine(attachment.mimeType)}; name="${ascii}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "",
      wrap(attachment.content),
    );
  }
  lines.push(`--${boundary}--`, "");
  return lines.join("\r\n");
}
