/** Tells the screen which emails a request sent, so that it can confirm them. */
import { AsyncLocalStorage } from "async_hooks";
import type { NextFunction, Request, Response } from "express";
import type { SenderType } from "../../repositories/email.repository";

export const sentEmailsHeader = "X-Emails-Sent";

export interface SentEmail {
  recipient: SenderType;
  to: string;
  purpose: string;
}

const requests = new AsyncLocalStorage<SentEmail[]>();

/** Adds the emails sent while answering a request to the response, whether or not the rest of it succeeded. */
export function reportSentEmails(_req: Request, res: Response, next: NextFunction): void {
  const sent: SentEmail[] = [];
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (sent.length > 0 && !res.headersSent) res.setHeader(sentEmailsHeader, encodeURIComponent(JSON.stringify(sent)));
    return json(body);
  }) as Response["json"];
  requests.run(sent, next);
}

export function noteSentEmail(email: SentEmail): void {
  requests.getStore()?.push(email);
}
