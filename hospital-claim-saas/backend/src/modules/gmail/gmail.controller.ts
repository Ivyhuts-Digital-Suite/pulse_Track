import { timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { transaction } from "../../config/db";
import { env } from "../../config/env";
import { findActiveHospitalId } from "../../repositories/hospital.repository";
import {
  dismissEmail,
  findEmail,
  findGmailState,
  listContacts,
  listUnmatchedEmails,
  mailRevision,
  replaceContacts,
  type EmailContact,
} from "../../repositories/email.repository";
import { findJourney, findOpenPatientJourney, insertJourney, saveJourneyData } from "../../repositories/journey.repository";
import { findPatientByUhid, findTenantPatient, linkPatientEmail } from "../../repositories/patient.repository";
import { currentEpisode, openEpisodes } from "../journeys/journey.episodes";
import { isId } from "../../repositories/shared";
import { UserRole } from "../../types/workflow.types";
import { recordAuditEvent } from "../audit/audit.service";
import { canEditStage } from "../journeys/journey.state";
import type { StageNumber } from "../journeys/journey.types";
import { patientSchema, registerPatient } from "../patients/patients.controller";
import { consentPage, escapeHtml } from "../shared/consentPage";
import { gmailAccess } from "./gmail.access";
import { canStartGmailConsent, gmailScopes, isGmailConfigured, mailGateway, oauthClient } from "./gmail.client";
import { assignUnmatched, autoSync, renewWatch, syncMailbox, unmatchedAttachment } from "./gmail.sync";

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
      autoSyncSeconds: env.GMAIL_AUTO_SYNC_SECONDS,
      autoRegister: env.GMAIL_AUTO_REGISTER !== "false",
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

/** Google redirects here after consent. The signed state proves that an administrator started it. */
export async function oauthCallback(req: Request, res: Response): Promise<void> {
  try {
    const payload = jwt.verify(String(req.query.state ?? ""), env.JWT_SECRET);
    if (typeof payload === "string" || payload.purpose !== "gmail-consent") throw new Error("Unexpected state");
  } catch {
    consentPage(res, 400, "Link expired", "<p>Start the Gmail connection again from Settings.</p>");
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  if (!code) {
    consentPage(res, 400, "Gmail not connected", "<p>Google did not return an authorization code.</p>");
    return;
  }
  try {
    const { tokens } = await oauthClient().getToken(code);
    if (!tokens.refresh_token) {
      consentPage(res, 400, "No refresh token received", "<p>Remove the app's access in your Google account, then connect again.</p>");
      return;
    }
    consentPage(res, 200, "Gmail authorised", `<p>Copy this value into <code>GMAIL_REFRESH_TOKEN</code> in the backend environment, then restart or redeploy. It is shown only once and is not stored by the app.</p><textarea readonly rows="4" style="width:100%">${escapeHtml(tokens.refresh_token)}</textarea>`);
  } catch (error) {
    console.error("Gmail consent failed", error instanceof Error ? error.message : error);
    consentPage(res, 502, "Gmail not connected", "<p>Google rejected the authorization. Check the client ID, secret and redirect URI.</p>");
  }
}

export async function sync(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json(await syncMailbox(req.user!.hospitalId));
  } catch (error) {
    next(error);
  }
}

/** Called by open screens on a timer. */
export async function liveSync(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await autoSync(req.user!.hospitalId);
    res.json({ revision: await mailRevision(req.user!.hospitalId) });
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

export async function attachmentContent(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    const index = Number(req.params.index);
    const file = isId(emailId) && Number.isInteger(index) && index >= 0 ? await unmatchedAttachment(req.user!.hospitalId, emailId, index) : null;
    if (!file) {
      res.status(404).json({ message: "That attachment cannot be read" });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", "attachment");
    res.type(file.mimeType).send(file.content);
  } catch (error) {
    next(error);
  }
}

const detail = z.string().trim().max(200).optional();
const registerSchema = z.object({
  patient: patientSchema,
  fields: z.object({ patientName: detail, policyNumber: detail, insurerName: detail, memberId: detail, sumInsured: detail }).strict().optional(),
  /** True when an operator checked the details in the registration form. */
  reviewed: z.boolean(),
}).strict();

/** Creates a patient from a waiting message and files its documents on the new journey. */
export async function registerFromEmail(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    const parsed = registerSchema.safeParse(req.body);
    const uhid = parsed.success ? (parsed.data.patient as { uhid?: string }).uhid?.replace(/\D/g, "") : undefined;
    if (!isId(emailId) || !parsed.success || !uhid) {
      res.status(400).json({ message: "A full name and a valid 12-digit ID number are required" });
      return;
    }
    if (!canEditStage(req.user!.role, 1)) {
      res.status(403).json({ message: "Your role cannot register patients from mail" });
      return;
    }
    const reviewed = parsed.data.reviewed as boolean;
    const email = await findEmail(emailId, req.user!.hospitalId);
    if (!email || email.journeyId) {
      res.status(404).json({ message: "That message is no longer waiting" });
      return;
    }
    if (!reviewed && (env.GMAIL_AUTO_REGISTER === "false" || email.senderType !== "UNKNOWN" || email.direction !== "INBOUND")) {
      res.status(409).json({ message: "This message needs to be registered by an operator" });
      return;
    }
    const given = parsed.data.patient as z.infer<typeof patientSchema>;
    const created = await registerPatient(req.user!, {
      ...given,
      uhid,
      // Without a review the sender is the only address that can be trusted to be theirs.
      email: reviewed ? given.email : email.fromAddress,
      verificationMethod: reviewed ? given.verificationMethod ?? "MANUAL" : "OCR",
    }, { requestHospital: reviewed });
    if (!created?.journey) {
      const existing = await findPatientByUhid(req.user!.hospitalId, uhid);
      res.status(409).json({
        message: existing
          ? `This ID number is already registered to ${existing.fullName}. Attach the email to them instead.`
          : "A patient with this ID number is already registered. Attach the email to them instead.",
        existingPatient: existing ? { patientId: existing._id, fullName: existing.fullName } : undefined,
      });
      return;
    }
    const journeyId = created.journey._id;
    const fields = Object.fromEntries(Object.entries((parsed.data.fields ?? {}) as Record<string, string | undefined>).filter(([, value]) => value)) as Record<string, string>;
    if (Object.keys(fields).length > 0) {
      await transaction(async (client) => {
        const journey = await findJourney(journeyId, req.user!.hospitalId, { client, lock: true });
        if (journey) await saveJourneyData(journey._id, { ...journey.data, fields: { ...journey.data.fields, "1": { ...fields, ...journey.data.fields?.["1"] } } }, client);
      });
    }
    // If filing fails here, the next mailbox check files it, since the sender is now a known patient.
    const filed = await assignUnmatched(req.user!.hospitalId, emailId, journeyId, 1, "PATIENT")
      .then(() => true)
      .catch((error: unknown) => {
        console.error("The new patient's documents could not be filed yet", error instanceof Error ? error.message : error);
        return false;
      });
    await recordAuditEvent(req.user!, journeyId, "PATIENT_REGISTERED_FROM_EMAIL", { reviewed });
    res.status(201).json({ journeyId, patientName: created.patient.fullName, filed, hospitalRequest: created.hospitalRequest });
  } catch (error) {
    next(error);
  }
}

const attachSchema = z.object({
  patientId: z.string().regex(/^[a-f\d]{24}$/i),
  /** Starts a new six-stage journey for a new illness or admission. */
  newEpisode: z.boolean(),
}).strict();

/** Files a waiting message on a registered patient's current journey, or a new one when theirs are finished. */
export async function attachToPatient(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    const parsed = attachSchema.safeParse(req.body);
    if (!isId(emailId) || !parsed.success) {
      res.status(400).json({ message: "Choose the patient to attach the email to" });
      return;
    }
    if (!canEditStage(req.user!.role, 1)) {
      res.status(403).json({ message: "Your role cannot file patient documents" });
      return;
    }
    const hospitalId = req.user!.hospitalId;
    const { patientId, newEpisode } = parsed.data as { patientId: string; newEpisode: boolean };
    const [email, patient] = await Promise.all([findEmail(emailId, hospitalId), findTenantPatient(patientId, hospitalId)]);
    if (!email || email.journeyId || email.direction !== "INBOUND" || !patient) {
      res.status(404).json({ message: "That message or patient was not found" });
      return;
    }
    let journey = newEpisode ? null : currentEpisode(await openEpisodes(hospitalId, patient._id));
    let started = false;
    if (!journey) {
      journey = await insertJourney({ hospitalId, patientId: patient._id });
      started = Boolean(journey);
      // A journey waiting for its claim already exists; that is the new episode.
      journey ??= await findOpenPatientJourney(patient._id, hospitalId);
    }
    if (!journey || await assignUnmatched(hospitalId, emailId, journey._id, 1, "PATIENT") === "missing") {
      res.status(409).json({ message: "The email could not be attached. Refresh and try again." });
      return;
    }
    await linkPatientEmail(patient._id, hospitalId, email.fromAddress);
    await recordAuditEvent(req.user!, journey.claimId ?? journey._id, "EMAIL_ATTACHED_TO_PATIENT", { newEpisode: started });
    res.json({ journeyId: journey._id, patientName: patient.fullName, newEpisode: started });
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
