import { timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { transaction } from "../../config/db";
import { env } from "../../config/env";
import { findActiveHospitalId } from "../../repositories/hospital.repository";
import {
  claimEmail,
  dismissEmail,
  emailState,
  findEmail,
  findGmailState,
  listContacts,
  mailRevision,
  releaseEmail,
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
import { hospitalChoice, patientSchema, registerPatient } from "../patients/patients.controller";
import { consentPage, escapeHtml } from "../shared/consentPage";
import { gmailAccess } from "./gmail.access";
import { canStartGmailConsent, gmailScopes, isGmailConfigured, mailGateway, oauthClient } from "./gmail.client";
import { canSeeEmail } from "./gmail.mailbox";
import { assignUnmatched, autoSync, identifyWaiting, prepareFiling, recheckFiling, renewWatch, syncMailbox, unmatchedAttachment } from "./gmail.sync";
import { waitingEmails } from "./gmail.waiting";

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
    // The same people see the same waiting mail here as in the Mailbox: the Clinical Team not a patient's documents.
    res.json((await waitingEmails(req.user!.hospitalId)).filter((email) => canSeeEmail(req.user!, email)));
  } catch (error) {
    next(error);
  }
}

interface Reply {
  status: number;
  body?: object;
}

const alreadyFiled: Reply = { status: 409, body: { code: "ALREADY_FILED", message: "This email has already been filed." } };
const notWaiting: Reply = { status: 404, body: { code: "NOT_WAITING", message: "That message is no longer waiting." } };
const inProgress: Reply = { status: 409, body: { code: "IN_PROGRESS", message: "This email is being registered or filed right now. Wait a moment." } };

const send = (res: Response, reply: Reply): void => {
  if (reply.body) res.status(reply.status).json(reply.body);
  else res.status(reply.status).end();
};

/**
 * Marks a waiting message as being worked on for as long as the work takes, so that nobody else
 * registers or files it meanwhile. The mark is lifted before the answer goes out.
 */
async function whileClaimed(hospitalId: string, emailId: string, work: () => Promise<Reply>): Promise<Reply> {
  if (!await claimEmail(emailId, hospitalId)) {
    const state = await emailState(emailId, hospitalId);
    if (!state || state.dismissed) return notWaiting;
    return state.filed ? alreadyFiled : inProgress;
  }
  try {
    return await work();
  } finally {
    await releaseEmail(emailId).catch((error: unknown) => console.error("A message could not be released", error instanceof Error ? error.message : error));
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
    if (!journey) {
      res.status(404).json({ message: "The journey was not found" });
      return;
    }
    send(res, await whileClaimed(req.user!.hospitalId, emailId, async () => {
      if (await assignUnmatched(req.user!.hospitalId, emailId, journeyId, stage) === "missing") return notWaiting;
      await recordAuditEvent(req.user!, journey.claimId ?? journey._id, "EMAIL_ASSIGNED", { stage });
      return { status: 204 };
    }));
  } catch (error) {
    next(error);
  }
}

export async function attachmentContent(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    const index = Number(req.params.index);
    if (isId(emailId) && (await emailState(emailId, req.user!.hospitalId))?.filed) {
      send(res, alreadyFiled);
      return;
    }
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
  /** Details the documents offered that the operator removed. */
  cleared: z.array(z.enum(["policyNumber", "insurerName", "memberId", "sumInsured"])).max(4).optional(),
  /** True when an operator checked the details in the registration form. */
  reviewed: z.boolean(),
  ...hospitalChoice,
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
    if (!email) {
      send(res, notWaiting);
      return;
    }
    if (email.journeyId) {
      send(res, alreadyFiled);
      return;
    }
    if (!reviewed && (env.GMAIL_AUTO_REGISTER === "false" || email.senderType !== "UNKNOWN" || email.direction !== "INBOUND")) {
      res.status(409).json({ message: "This message needs to be registered by an operator" });
      return;
    }
    const given = parsed.data.patient as z.infer<typeof patientSchema>;
    send(res, await whileClaimed(req.user!.hospitalId, emailId, async () => {
      // The documents are read from Gmail first. When Gmail cannot be reached, nobody is registered, so the
      // email is not left behind next to a patient made from it.
      const prepared = await prepareFiling(req.user!.hospitalId, emailId);
      if (!prepared) return alreadyFiled;
      const created = await registerPatient(req.user!, {
        ...given,
        uhid,
        // Without a review the sender is the only address that can be trusted to be theirs.
        email: reviewed ? given.email : email.fromAddress,
        verificationMethod: reviewed ? given.verificationMethod ?? "MANUAL" : "OCR",
      }, {
        // Only a person can ask for the hospital to be written to.
        requestHospital: reviewed && parsed.data.requestHospital === true,
        hospitalEmail: parsed.data.hospitalEmail as string | undefined,
      });
      if (!created?.journey) {
        const existing = await findPatientByUhid(req.user!.hospitalId, uhid);
        return {
          status: 409,
          body: {
            message: existing
              ? `This ID number is already registered to ${existing.fullName}. Attach the email to them instead.`
              : "A patient with this ID number is already registered. Attach the email to them instead.",
            existingPatient: existing ? { patientId: existing._id, fullName: existing.fullName } : undefined,
          },
        };
      }
      const journeyId = created.journey._id;
      const fields = Object.fromEntries(Object.entries((parsed.data.fields ?? {}) as Record<string, string | undefined>).filter(([, value]) => value)) as Record<string, string>;
      let filed = false;
      // The patient exists from here on, so a failure is reported alongside them rather than as a failed registration.
      try {
        const cleared = (parsed.data.cleared ?? []) as string[];
        const reviewedFields = Object.keys(fields).length > 0 || cleared.length > 0;
        await transaction(async (client) => {
          const journey = await findJourney(journeyId, req.user!.hospitalId, { client, lock: true });
          // Remembered so that the email is never offered for this patient again, and is filed later if not now.
          if (journey) await saveJourneyData(journey._id, {
            ...journey.data,
            sourceEmailId: emailId,
            ...(reviewedFields ? {
              fields: { ...journey.data.fields, "1": { ...fields, ...journey.data.fields?.["1"] } },
              manualFields: { ...journey.data.manualFields, "1": cleared },
            } : {}),
          }, client);
        });
      } catch (error) {
        console.error("The details read from the new patient's email could not be saved", error instanceof Error ? error.message : error);
      }
      // Tried twice, since a copy to Drive can fail for a moment. Mail checks keep trying after that.
      for (let attempt = 1; attempt <= 2 && !filed; attempt += 1) {
        try {
          const outcome = await assignUnmatched(req.user!.hospitalId, emailId, journeyId, 1, "PATIENT", prepared);
          filed = outcome === "assigned";
          if (outcome === "missing") break;
        } catch (error) {
          console.error(`The new patient's documents could not be filed (attempt ${attempt})`, error instanceof Error ? error.message : error);
        }
      }
      await recordAuditEvent(req.user!, journeyId, "PATIENT_REGISTERED_FROM_EMAIL", { reviewed, filed });
      return {
        status: 201,
        body: {
          journeyId,
          patientId: created.patient._id,
          patientName: created.patient.fullName,
          filed,
          ...(filed ? {} : { filingError: "The patient was registered, but the email's documents could not be filed yet. The next mail check files them, or use File Documents to try now." }),
          hospitalRequest: created.hospitalRequest,
        },
      };
    }));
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
    if (!email || email.direction !== "INBOUND" || !patient) {
      res.status(404).json({ message: "That message or patient was not found" });
      return;
    }
    send(res, await whileClaimed(hospitalId, emailId, async () => {
      let journey = newEpisode ? null : currentEpisode(await openEpisodes(hospitalId, patient._id));
      let started = false;
      if (!journey) {
        journey = await insertJourney({ hospitalId, patientId: patient._id });
        started = Boolean(journey);
        // A journey waiting for its claim already exists; that is the new episode.
        journey ??= await findOpenPatientJourney(patient._id, hospitalId);
      }
      const failed: Reply = { status: 502, body: { message: "The documents could not be filed. Try again." } };
      if (!journey) return failed;
      try {
        if (await assignUnmatched(hospitalId, emailId, journey._id, 1, "PATIENT") === "missing") return notWaiting;
      } catch (error) {
        console.error("A message could not be attached to a patient", error instanceof Error ? error.message : error);
        return failed;
      }
      await linkPatientEmail(patient._id, hospitalId, email.fromAddress);
      await recordAuditEvent(req.user!, journey.claimId ?? journey._id, "EMAIL_ATTACHED_TO_PATIENT", { newEpisode: started });
      return { status: 200, body: { journeyId: journey._id, patientName: patient.fullName, newEpisode: started } };
    }));
  } catch (error) {
    next(error);
  }
}

export async function dismiss(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    if (!isId(emailId)) {
      res.status(404).json({ message: "Message not found" });
      return;
    }
    send(res, await whileClaimed(req.user!.hospitalId, emailId, async () =>
      await dismissEmail(emailId, req.user!.hospitalId) ? { status: 204 } : notWaiting));
  } catch (error) {
    next(error);
  }
}

const readTextSchema = z.object({ text: z.string().max(200000) }).strict();

/** Checks a provisionally filed message against what was read from its documents. */
export async function recheck(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    const parsed = readTextSchema.safeParse(req.body);
    if (!isId(emailId) || !parsed.success) {
      res.status(400).json({ message: "Send the text read from the documents" });
      return;
    }
    const email = await findEmail(emailId, req.user!.hospitalId);
    if (!email?.stage || !canEditStage(req.user!.role, email.stage)) {
      res.status(email ? 403 : 404).json({ message: email ? readOnly : "Message not found" });
      return;
    }
    const result = await recheckFiling(req.user!.hospitalId, emailId, parsed.data.text as string);
    if (result.status === "returned") await recordAuditEvent(req.user!, email.journeyId!, "EMAIL_RETURNED_FOR_REVIEW", { reason: result.reason });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

const identifySchema = z.object({ texts: z.array(z.object({ index: z.number().int().min(0).max(50), text: z.string().max(60000) }).strict()).max(10) }).strict();

/** Files a waiting hospital or insurer message when the text read from its documents names one active patient. */
export async function identify(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    const parsed = identifySchema.safeParse(req.body);
    if (!isId(emailId) || !parsed.success) {
      res.status(400).json({ message: "Send the text read from the attachments" });
      return;
    }
    const email = await findEmail(emailId, req.user!.hospitalId);
    if (!email) {
      send(res, notWaiting);
      return;
    }
    if (!canEditStage(req.user!.role, email.senderType === "INSURER" ? 3 : 2)) {
      res.status(403).json({ message: readOnly });
      return;
    }
    const result = await identifyWaiting(req.user!.hospitalId, emailId, parsed.data.texts as Array<{ index: number; text: string }>);
    if (result.journeyId) await recordAuditEvent(req.user!, result.journeyId, "EMAIL_FILED_FROM_DOCUMENTS", {});
    res.json(result);
  } catch (error) {
    next(error);
  }
}

const readOnly = "Your role cannot file documents on that stage";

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
