import type { Queryable } from "../../config/db";
import type { ClaimRecord } from "../../repositories/claim.repository";
import { insertEmail, type SenderType } from "../../repositories/email.repository";
import type { JourneyFileRecord, JourneyRecord } from "../../repositories/journey.repository";
import { journeyFileContent } from "../journeys/journey.files";
import type { StageNumber } from "../journeys/journey.types";
import { mailGateway } from "./gmail.client";
import { buildRawMail, maskIds } from "./gmail.compose";
import { noteSentEmail } from "./gmail.sent";

// Gmail accepts 25 MB per message; encoding adds roughly a third.
const maximumTotalSize = 17 * 1024 * 1024;

export class MailSendError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
    this.name = "MailSendError";
  }
}

export interface JourneyMail {
  journey: JourneyRecord;
  claim?: ClaimRecord;
  uhid: string;
  to: string;
  recipientType: SenderType;
  /** What the email is for, as the confirmation on screen words it. */
  purpose: string;
  stage: StageNumber;
  subject: string;
  body: string;
  files?: JourneyFileRecord[];
  thread?: { threadId: string; rfcMessageId?: string; subject: string };
}

/** Sends a message from the hospital mailbox and records it on the journey. */
export async function sendJourneyMail(mail: JourneyMail, client: Queryable): Promise<void> {
  const gateway = mailGateway();
  const attachments: Array<{ name: string; mimeType: string; content: Buffer }> = [];
  for (const file of mail.files ?? []) {
    const content = await journeyFileContent(mail.journey, mail.claim, file);
    if (!content) throw new MailSendError(`"${file.originalName}" has no stored copy. Upload it again before sending.`, 409);
    attachments.push({ name: maskIds(file.originalName, mail.uhid), mimeType: file.mimeType, content });
  }
  if (attachments.reduce((total, item) => total + item.content.length, 0) > maximumTotalSize) {
    throw new MailSendError("The attachments are too large for one email. Remove some documents and try again.", 413);
  }

  // Gmail keeps a reply in its thread only when the subject still matches.
  const subject = mail.thread ? `Re: ${mail.thread.subject.replace(/^(?:\s*re:)+\s*/i, "")}` : mail.subject;
  const maskedSubject = maskIds(subject, mail.uhid);
  let sent: { id: string; threadId: string };
  try {
    sent = await gateway.send({
      raw: buildRawMail({
        from: gateway.userEmail,
        to: mail.to,
        subject: maskedSubject,
        body: mail.body,
        inReplyTo: mail.thread?.rfcMessageId,
        attachments,
      }),
      threadId: mail.thread?.threadId,
    });
  } catch (error) {
    console.error("Gmail send failed", error instanceof Error ? error.message : error);
    throw new MailSendError("Gmail did not accept the message. Check the Gmail connection and try again.");
  }
  noteSentEmail({ recipient: mail.recipientType, to: mail.to, purpose: mail.purpose });

  await insertEmail({
    hospitalId: mail.journey.hospitalId,
    gmailId: sent.id,
    threadId: sent.threadId,
    direction: "OUTBOUND",
    senderType: mail.recipientType,
    journeyId: mail.journey._id,
    stage: mail.stage,
    fromAddress: gateway.userEmail,
    toAddress: mail.to,
    subject: maskedSubject,
    body: mail.body,
    attachments: attachments.map((item) => ({ name: item.name, mimeType: item.mimeType, size: item.content.length })),
    sentAt: new Date(),
  }, client);
}
