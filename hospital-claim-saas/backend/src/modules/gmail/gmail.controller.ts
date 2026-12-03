import { timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { transaction } from "../../config/db";
import { env } from "../../config/env";
import { findActiveHospitalId } from "../../repositories/hospital.repository";
import {
  dismissEmail,
  findGmailState,
  listContacts,
  listUnmatchedEmails,
  replaceContacts,
  type EmailContact,
} from "../../repositories/email.repository";
import { findJourney } from "../../repositories/journey.repository";
import { isId } from "../../repositories/shared";
import { UserRole } from "../../types/workflow.types";
import { recordAuditEvent } from "../audit/audit.service";
import { canEditStage } from "../journeys/journey.state";
import type { StageNumber } from "../journeys/journey.types";
import { gmailAccess } from "./gmail.access";
import { canStartGmailConsent, gmailScopes, isGmailConfigured, mailGateway, oauthClient } from "./gmail.client";
import { assignUnmatched, renewWatch, syncMailbox } from "./gmail.sync";

/** Blocks accounts that may not use the mailbox, and explains when Gmail is not set up. */
export function requireGmail(req: Request, res: Response, next: NextFunction): void {
  const access = gmailAccess(req.user!);
  if (!access.allowed) res.status(403).json({ message: access.reason });
  else if (!access.configured) res.status(409).json({ message: "Gmail is not configured." });
  else next();
}

export function requireGmailAccount(req: Request, res: Response, next: NextFunction): void {
  const access = gmailAccess(req.user!);
  if (!access.allowed) res.status(403).json({ message: access.reason });
  else next();
}

export async function gmailStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const access = gmailAccess(req.user!);
    const state = access.allowed ? await findGmailState(req.user!.hospitalId) : {};
    res.json({
      ...access,
      userEmail: access.allowed && access.configured ? mailGateway().userEmail : null,
      lastSyncedAt: state.lastSyncedAt ?? null,
      watchExpiresAt: state.watchExpiresAt ?? null,
      pushConfigured: Boolean(env.GMAIL_PUBSUB_TOPIC && env.GMAIL_WEBHOOK_TOKEN),
      canConnect: access.allowed && req.user!.role === UserRole.ADMIN && canStartGmailConsent(),
    });
  } catch (error) {
    next(error);
  }
}

export function authUrl(req: Request, res: Response): void {
  if (!canStartGmailConsent()) {
    res.status(409).json({ message: "Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REDIRECT_URI first." });
    return;
  }
  const state = jwt.sign({ purpose: "gmail-consent", userId: req.user!.userId }, env.JWT_SECRET, { expiresIn: "10m" });
  res.json({
    url: oauthClient().generateAuthUrl({ access_type: "offline", prompt: "consent", scope: gmailScopes, state }),
  });
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function page(res: Response, status: number, title: string, body: string): void {
  res.status(status)
    .set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" })
    .type("html")
    .send(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:sans-serif;max-width:42rem;margin:3rem auto;padding:0 1rem"><h1>${title}</h1>${body}</body>`);
}

/** Google redirects here after consent. The signed state proves that an administrator started it. */
export async function oauthCallback(req: Request, res: Response): Promise<void> {
  try {
    const payload = jwt.verify(String(req.query.state ?? ""), env.JWT_SECRET);
    if (typeof payload === "string" || payload.purpose !== "gmail-consent") throw new Error("Unexpected state");
  } catch {
    page(res, 400, "Link expired", "<p>Start the Gmail connection again from Settings.</p>");
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  if (!code) {
    page(res, 400, "Gmail not connected", "<p>Google did not return an authorization code.</p>");
    return;
  }
  try {
    const { tokens } = await oauthClient().getToken(code);
    if (!tokens.refresh_token) {
      page(res, 400, "No refresh token received", "<p>Remove the app's access in your Google account, then connect again.</p>");
      return;
    }
    page(res, 200, "Gmail authorised", `<p>Copy this value into <code>GMAIL_REFRESH_TOKEN</code> in the backend environment, then restart or redeploy. It is shown only once and is not stored by the app.</p><textarea readonly rows="4" style="width:100%">${escapeHtml(tokens.refresh_token)}</textarea>`);
  } catch (error) {
    console.error("Gmail consent failed", error instanceof Error ? error.message : error);
    page(res, 502, "Gmail not connected", "<p>Google rejected the authorization. Check the client ID, secret and redirect URI.</p>");
  }
}

export async function sync(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json(await syncMailbox(req.user!.hospitalId));
  } catch (error) {
    next(error);
  }
}

function sameToken(given: string): boolean {
  const expected = Buffer.from(env.GMAIL_WEBHOOK_TOKEN);
  const received = Buffer.from(given);
  return expected.length > 0 && expected.length === received.length && timingSafeEqual(expected, received);
}

/** Called by Google Pub/Sub when new mail arrives. The notification itself is not trusted; the mailbox is read. */
export async function webhook(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!sameToken(String(req.query.token ?? ""))) {
      res.status(401).json({ message: "Invalid webhook token" });
      return;
    }
    const hospitalId = await findActiveHospitalId("CITYCARE");
    if (isGmailConfigured() && hospitalId) await syncMailbox(hospitalId);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

export async function watch(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!env.GMAIL_PUBSUB_TOPIC) {
      res.status(409).json({ message: "Set GMAIL_PUBSUB_TOPIC to use push notifications." });
      return;
    }
    res.json({ watchExpiresAt: await renewWatch(req.user!.hospitalId, mailGateway(), true) });
  } catch (error) {
    next(error);
  }
}

export async function unmatched(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json(await listUnmatchedEmails(req.user!.hospitalId));
  } catch (error) {
    next(error);
  }
}

const assignSchema = z.object({
  journeyId: z.string().regex(/^[a-f\d]{24}$/i),
  stage: z.union([z.literal(1), z.literal(2), z.literal(3)]),
}).strict();

export async function assign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    const parsed = assignSchema.safeParse(req.body);
    if (!isId(emailId) || !parsed.success) {
      res.status(400).json({ message: "Choose a patient journey and stage" });
      return;
    }
    const { journeyId, stage } = parsed.data as { journeyId: string; stage: StageNumber };
    if (!canEditStage(req.user!.role, stage)) {
      res.status(403).json({ message: "Your role cannot file mail on that stage" });
      return;
    }
    const journey = await findJourney(journeyId, req.user!.hospitalId);
    if (!journey || await assignUnmatched(req.user!.hospitalId, emailId, journeyId, stage) === "missing") {
      res.status(404).json({ message: "The message or journey was not found" });
      return;
    }
    await recordAuditEvent(req.user!, journey.claimId ?? journey._id, "EMAIL_ASSIGNED", { stage });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

export async function dismiss(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    if (!isId(emailId) || !await dismissEmail(emailId, req.user!.hospitalId)) {
      res.status(404).json({ message: "Message not found" });
      return;
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

const contactsSchema = z.object({
  contacts: z.array(z.object({
    kind: z.enum(["HOSPITAL", "INSURER"]),
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().toLowerCase().email().max(254),
  }).strict()).max(100),
}).strict();

export async function getContacts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json(await listContacts(req.user!.hospitalId));
  } catch (error) {
    next(error);
  }
}

export async function saveContacts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = contactsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Every contact needs a name and a valid email address" });
      return;
    }
    await transaction((client) => replaceContacts(req.user!.hospitalId, parsed.data.contacts as Array<Omit<EmailContact, "_id">>, client));
    await recordAuditEvent(req.user!, req.user!.hospitalId, "EMAIL_CONTACTS_UPDATED", { count: parsed.data.contacts.length });
    res.json(await listContacts(req.user!.hospitalId));
  } catch (error) {
    next(error);
  }
}
