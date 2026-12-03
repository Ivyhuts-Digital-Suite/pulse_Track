import { auth, gmail, type gmail_v1 } from "@googleapis/gmail";
import { env } from "../../config/env";

export const gmailScopes = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
];

export interface MailAttachmentInfo {
  attachmentId: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface MailMessage {
  id: string;
  threadId: string;
  rfcMessageId?: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  sentAt: Date;
  attachments: MailAttachmentInfo[];
}

export interface OutgoingMail {
  /** A complete RFC 2822 message. */
  raw: string;
  threadId?: string;
}

/** The mailbox operations the app needs, so that tests can supply a stand-in mailbox. */
export interface MailGateway {
  userEmail: string;
  send(mail: OutgoingMail): Promise<{ id: string; threadId: string }>;
  search(query: string, maximum: number): Promise<string[]>;
  threadMessageIds(threadId: string): Promise<string[]>;
  message(id: string): Promise<MailMessage>;
  attachment(messageId: string, attachmentId: string): Promise<Buffer>;
  watch(topic: string): Promise<{ expiresAt: Date }>;
}

export class GmailNotConfiguredError extends Error {
  constructor() {
    super("Gmail is not configured. Fill in the GMAIL_ settings in the backend environment.");
    this.name = "GmailNotConfiguredError";
  }
}

let override: MailGateway | null = null;
let cached: MailGateway | null = null;

export function setMailGateway(gateway: MailGateway | null): void {
  override = gateway;
}

export function isGmailConfigured(): boolean {
  return override !== null ||
    Boolean(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN && env.GMAIL_USER_EMAIL);
}

export function canStartGmailConsent(): boolean {
  return Boolean(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REDIRECT_URI);
}

export function oauthClient() {
  return new auth.OAuth2(env.GMAIL_CLIENT_ID, env.GMAIL_CLIENT_SECRET, env.GMAIL_REDIRECT_URI || undefined);
}

export function mailGateway(): MailGateway {
  if (override) return override;
  if (!isGmailConfigured()) throw new GmailNotConfiguredError();
  if (!cached) cached = googleGateway();
  return cached;
}

function header(message: gmail_v1.Schema$Message, name: string): string {
  return message.payload?.headers?.find((item) => item.name?.toLowerCase() === name)?.value ?? "";
}

function decode(data: string | null | undefined): string {
  return data ? Buffer.from(data, "base64url").toString("utf8") : "";
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<blockquote[\s\S]*<\/blockquote>/gi, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, "\"")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export function parseGmailMessage(message: gmail_v1.Schema$Message): MailMessage {
  const plain: string[] = [];
  const html: string[] = [];
  const attachments: MailAttachmentInfo[] = [];
  const walk = (part: gmail_v1.Schema$MessagePart | undefined): void => {
    if (!part) return;
    if (part.filename && part.body?.attachmentId) {
      attachments.push({
        attachmentId: part.body.attachmentId,
        name: part.filename,
        mimeType: part.mimeType ?? "application/octet-stream",
        size: part.body.size ?? 0,
      });
    } else if (part.mimeType === "text/plain") {
      plain.push(decode(part.body?.data));
    } else if (part.mimeType === "text/html") {
      html.push(decode(part.body?.data));
    }
    part.parts?.forEach(walk);
  };
  walk(message.payload);
  return {
    id: message.id ?? "",
    threadId: message.threadId ?? "",
    rfcMessageId: header(message, "message-id") || undefined,
    from: header(message, "from"),
    to: header(message, "to"),
    subject: header(message, "subject"),
    body: (plain.join("\n").trim() || htmlToText(html.join("\n"))).slice(0, 20000),
    sentAt: new Date(Number(message.internalDate ?? Date.now())),
    attachments,
  };
}

function googleGateway(): MailGateway {
  const credentials = oauthClient();
  credentials.setCredentials({ refresh_token: env.GMAIL_REFRESH_TOKEN });
  const api = gmail({ version: "v1", auth: credentials, timeout: 20000 });
  const userId = "me";
  return {
    userEmail: env.GMAIL_USER_EMAIL,
    async send({ raw, threadId }) {
      const { data } = await api.users.messages.send({
        userId,
        requestBody: { raw: Buffer.from(raw, "utf8").toString("base64url"), threadId },
      });
      return { id: data.id ?? "", threadId: data.threadId ?? "" };
    },
    async search(query, maximum) {
      const { data } = await api.users.messages.list({ userId, q: query, maxResults: maximum });
      return (data.messages ?? []).map((item) => item.id ?? "").filter(Boolean);
    },
    async threadMessageIds(threadId) {
      const { data } = await api.users.threads.get({ userId, id: threadId, format: "minimal" });
      return (data.messages ?? []).map((item) => item.id ?? "").filter(Boolean);
    },
    async message(id) {
      const { data } = await api.users.messages.get({ userId, id, format: "full" });
      return parseGmailMessage(data);
    },
    async attachment(messageId, attachmentId) {
      const { data } = await api.users.messages.attachments.get({ userId, messageId, id: attachmentId });
      return Buffer.from(data.data ?? "", "base64url");
    },
    async watch(topic) {
      const { data } = await api.users.watch({ userId, requestBody: { topicName: topic, labelIds: ["INBOX"] } });
      return { expiresAt: new Date(Number(data.expiration ?? 0)) };
    },
  };
}
