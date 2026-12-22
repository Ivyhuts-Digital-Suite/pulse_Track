/** The operator actions that move a journey from one stage to the next. */
import { z } from "zod";
import { transaction, type Queryable } from "../../config/db";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { findTenantClaim, saveClaim, type ClaimRecord } from "../../repositories/claim.repository";
import { listJourneyEmails } from "../../repositories/email.repository";
import { findJourney, listFiles, saveJourneyData, type JourneyFileRecord, type JourneyRecord } from "../../repositories/journey.repository";
import { findTenantPatient, setPatientEmail, type PatientRecord } from "../../repositories/patient.repository";
import { WorkflowStage } from "../../types/workflow.types";
import { recordAuditEvent } from "../audit/audit.service";
import { gmailAccess } from "../gmail/gmail.access";
import { MailSendError, sendJourneyMail, type JourneyMail } from "../gmail/gmail.send";
import { approvalNoticeMail, denialNoticeMail, hospitalRequestMail, insurerSubmissionMail, patientDocumentsMail, paymentRequestMail, queryReplyMail, settlementNoticeMail, type DocumentNeeds, type MailSubject } from "../gmail/gmail.templates";
import { isIdCard } from "./journey.idcards";
import { claimNumber, patientEmailOf } from "./journey.service";
import { canEditStage, deriveJourney, hospitalStage, insurerState, patientBalance, patientStage } from "./journey.state";
import { kindLabels, requiredHospitalKinds, requiredPatientKinds, type FileKind, type InsurerProgress, type JourneyData, type NoticeKind, type StageNumber } from "./journey.types";

export class ActionError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ActionError";
  }
}

const email = z.string().trim().toLowerCase().email().max(254);
const optionalEmail = z.union([email, z.literal("")]).optional();
const amount = z.number().finite().nonnegative().max(1e12);
const text = z.string().trim().max(2000);
const fileId = z.string().regex(/^[a-f\d]{24}$/i);

const schemas = {
  requestHospital: z.object({ to: optionalEmail, send: z.boolean() }).strict(),
  requestPatient: z.object({ to: optionalEmail }).strict(),
  submitInsurer: z.object({
    to: optionalEmail,
    send: z.boolean(),
    claimedAmount: amount.positive(),
    // Insurers need the patient's government ID, so it goes unless the operator leaves it out.
    includeGovId: z.boolean().default(true),
    /** Other stage 1 documents the operator chose to send. */
    extraFileIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(20).default([]),
    note: text.optional(),
  }).strict(),
  decide: z.object({
    decision: z.enum(["APPROVED", "PARTIAL", "QUERY", "REJECTED"]),
    approvedAmount: amount.optional(),
    reference: z.string().trim().max(120).optional(),
    reason: text.optional(),
  }).strict(),
  dismissSuggestion: z.object({}).strict(),
  queryReply: z.object({ to: optionalEmail, send: z.boolean(), note: text.min(1), fileIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(10).default([]) }).strict(),
  resubmit: z.object({}).strict(),
  recordPayment: z.object({ amount: amount.positive(), utr: z.string().trim().min(3).max(80), paidOn: z.string().date() }).strict(),
  requestPayment: z.object({ to: optionalEmail }).strict(),
  notifyDenial: z.object({ to: optionalEmail, send: z.boolean(), payableAmount: amount }).strict(),
  markCollected: z.object({
    patientAmount: amount.optional(),
    receiptNo: z.string().trim().max(80).optional(),
    notes: text.optional(),
    /** Documents attached to the settlement email. */
    noticeFileIds: z.array(fileId).max(10).default([]),
  }).strict(),
  setPatientEmail: z.object({ email: z.union([email, z.literal("")]) }).strict(),
  sendNotice: z.object({ kind: z.enum(["approval", "settlement", "rejection"]), fileIds: z.array(fileId).max(10).optional() }).strict(),
  holdJourney: z.object({ reason: z.string().trim().min(3).max(500) }).strict(),
  resumeJourney: z.object({}).strict(),
  rejectJourney: z.object({ reason: z.string().trim().min(3).max(500) }).strict(),
};

export type ActionName = keyof typeof schemas;

export const actionStages: Record<ActionName, StageNumber> = {
  setPatientEmail: 1,
  requestPatient: 1,
  requestHospital: 2,
  submitInsurer: 3,
  decide: 3,
  dismissSuggestion: 3,
  queryReply: 3,
  resubmit: 3,
  recordPayment: 4,
  requestPayment: 4,
  notifyDenial: 5,
  markCollected: 6,
  // Open to everyone who can take the step that sends it.
  sendNotice: 6,
  // Review is stage 1 or 2; who may stop it is settled by the stage the journey is on.
  holdJourney: 2,
  resumeJourney: 2,
  rejectJourney: 2,
};

export function isActionName(value: string): value is ActionName {
  return Object.prototype.hasOwnProperty.call(schemas, value);
}

interface Context {
  user: AuthenticatedUser;
  journey: JourneyRecord;
  data: JourneyData;
  claim?: ClaimRecord;
  patient?: PatientRecord;
  files: JourneyFileRecord[];
  client: Queryable;
}

function mailSubject({ journey, claim, patient, data }: Context): MailSubject {
  return {
    tag: journey.tag,
    patientName: claim?.patient.name ?? patient?.fullName ?? "the patient",
    uhid: claim?.patient.patientId ?? patient?.uhid ?? "",
    policyNumber: claim?.policy.policyNumber || data.fields?.["1"]?.policyNumber,
    claimNumber: claim ? claimNumber(claim) : undefined,
  };
}

async function deliver(context: Context, mail: Omit<JourneyMail, "journey" | "claim" | "uhid">): Promise<void> {
  const access = gmailAccess(context.user);
  if (!access.allowed) throw new ActionError(403, access.reason ?? "Your account cannot use Gmail.");
  if (!access.configured) throw new ActionError(409, "Gmail is not configured. Record the step manually instead.");
  if (!mail.to) throw new ActionError(400, "Enter the recipient's email address.");
  await sendJourneyMail({ ...mail, journey: context.journey, claim: context.claim, uhid: mailSubject(context).uhid }, context.client);
}

/** How the required documents are named in request emails. */
const requestLabels: Partial<Record<FileKind, string>> = {
  GOV_ID: "ID proof (government photo ID)",
  POLICY_CARD: "Health insurance card",
  DIAGNOSIS_REPORT: "Diagnosis report",
  CLINICAL_NOTES: "Clinical notes / discharge summary",
  ITEMIZED_BILL: "Itemized hospital bill",
};

/** The required documents of a stage that have arrived and those still missing, by label. */
export function documentNeeds(files: Array<{ stage: number; kind: FileKind; stored: boolean }>, stage: 1 | 2): DocumentNeeds {
  const required = stage === 1 ? requiredPatientKinds : requiredHospitalKinds;
  const has = (kind: FileKind) => files.some((file) => file.stage === stage && file.kind === kind && file.stored);
  const label = (kind: FileKind) => requestLabels[kind] ?? kindLabels[kind] ?? kind;
  return { missing: required.filter((kind) => !has(kind)).map(label), received: required.filter(has).map(label) };
}

export const stageOneFirst = "Complete & verify Stage 1 (Patient Documentation) first.";

function stageOneVerified(context: Context): boolean {
  return patientStage({ hasClaim: Boolean(context.claim), claimClosed: Boolean(context.claim?.isClosed), data: context.data, files: context.files }) === "VERIFIED";
}

function requireClaim(context: Context): ClaimRecord {
  if (!context.claim) throw new ActionError(409, "Create and confirm the claim first.");
  return context.claim;
}

function history(insurer: InsurerProgress | undefined, event: string, note?: string): InsurerProgress["history"] {
  return [...(insurer?.history ?? []), { at: new Date().toISOString(), event, ...(note ? { note } : {}) }].slice(-50);
}

const noticePurposes: Record<NoticeKind, string> = { approval: "claim approval notice", settlement: "claim settlement notice", rejection: "claim rejection notice" };

/** Emails the patient the outcome of their claim, once. */
async function emailPatient(context: Context, kind: NoticeKind): Promise<void> {
  const { data, claim } = context;
  const state = insurerState(data);
  const applies = kind === "approval" ? state === "APPROVED"
    : kind === "rejection" ? state === "REJECTED"
      : data.collection?.outcome === "SETTLED_INSURANCE";
  if (!applies) throw new ActionError(409, "There is nothing to tell the patient yet.");
  if (data.notices?.[kind]?.status === "SENT" || (kind === "rejection" && data.denial?.notifiedAt)) {
    throw new ActionError(409, "The patient has already been told.");
  }
  const to = patientEmailOf(context.journey, context.patient);
  if (!to) throw new ActionError(400, "No email address is saved for the patient. Add it on stage 1, then send again.");

  const subject = mailSubject(context);
  const files = kind === "settlement" ? settlementFiles(context, data.collection?.noticeFileIds ?? []) : [];
  const claimed = data.insurer?.claimedAmount ?? claim?.encounter.estimatedAmount;
  const payable = patientBalance(data) ?? claimed ?? 0;
  const mail = kind === "approval"
    ? approvalNoticeMail(subject, { approved: data.insurer?.approvedAmount, claimed, reference: data.insurer?.reference })
    : kind === "settlement"
      ? settlementNoticeMail(subject, { paid: data.collection?.insuranceAmount, utr: data.collection?.utr, patientPaid: data.collection?.patientAmount, receiptNo: data.collection?.receiptNo, documents: files.map((file) => file.originalName) })
      : denialNoticeMail(subject, { partial: false, reason: data.insurer?.reason ?? "Not stated", payable, claimed });
  await deliver(context, { to, recipientType: "PATIENT", purpose: noticePurposes[kind], stage: kind === "approval" ? 3 : kind === "rejection" ? 5 : 6, files, ...mail });

  const at = new Date().toISOString();
  data.notices = { ...data.notices, [kind]: { status: "SENT", at, to } };
  if (kind === "rejection") data.denial = { notifiedAt: at, notifiedTo: to, method: "EMAIL", payableAmount: payable };
}

/** The chosen settlement documents: only stored stage 4 and 6 documents can go to the patient. */
function settlementFiles(context: Context, ids: string[]): JourneyFileRecord[] {
  const files = context.files.filter((file) => ids.includes(file._id) && file.stored && (file.stage === 4 || file.stage === 6));
  if (files.length !== ids.length) throw new ActionError(400, "A chosen document is no longer on stage 4 or 6. Choose the documents again.");
  return files;
}

/**
 * Review can only stop or restart a journey before its claim has gone to the insurer, and only the people who
 * can act on that stage: a hold placed at stage 1 is lifted by those who could place it. Returns the stage.
 */
function reviewing(context: Context): StageNumber {
  if (insurerState(context.data) !== "NOT_SUBMITTED") throw new ActionError(409, "The claim has gone to the insurer. It can no longer be rejected or held here.");
  const progress = deriveJourney({ hasClaim: Boolean(context.claim), claimClosed: Boolean(context.claim?.isClosed), data: context.data, files: context.files });
  const stage = context.data.hold?.stage ?? progress.currentStage;
  if (stage > 2 || !canEditStage(context.user.role, stage)) {
    throw new ActionError(403, "Your role cannot reject, hold or resume the journey at this step.");
  }
  return stage;
}

type Handlers = { [Name in ActionName]: (context: Context, input: z.infer<(typeof schemas)[Name]>) => Promise<void> };

const handlers: Handlers = {
  async setPatientEmail(context, input) {
    if (input.email) context.data.patientEmail = input.email;
    else delete context.data.patientEmail;
    if (context.patient) await setPatientEmail(context.patient._id, context.journey.hospitalId, input.email, context.client);
  },

  async requestPatient(context, input) {
    if (stageOneVerified(context)) throw new ActionError(409, "The patient's documents are already verified.");
    const needs = documentNeeds(context.files, 1);
    if (needs.missing.length === 0) throw new ActionError(409, "All the patient's documents have been received. Save stage 1 to verify them.");
    const to = input.to || patientEmailOf({ ...context.journey, data: context.data }, context.patient) || "";
    if (!to) throw new ActionError(400, "Save the patient's email address first.");
    await deliver(context, { to, recipientType: "PATIENT", purpose: "missing documents request", stage: 1, ...patientDocumentsMail(mailSubject(context), needs) });
    context.data.patientRequest = { requestedAt: new Date().toISOString(), requestedTo: to };
  },

  async requestHospital(context, input) {
    // Stage 2 follows stage 1. Hospital mail that comes early is still filed; only asking for it waits.
    if (!stageOneVerified(context)) throw new ActionError(409, stageOneFirst);
    if (input.send) {
      const needs = documentNeeds(context.files, 2);
      if (needs.missing.length === 0) throw new ActionError(409, "All the hospital documents have been received. Save stage 2 to verify them.");
      const mail = hospitalRequestMail(mailSubject(context), needs);
      await deliver(context, { to: input.to ?? "", recipientType: "HOSPITAL", purpose: "medical documents request", stage: 2, ...mail });
    }
    context.data.hospital = {
      requestedAt: new Date().toISOString(),
      requestedTo: input.to || context.data.hospital?.requestedTo,
      method: input.send ? "EMAIL" : "MANUAL",
    };
  },

  async submitInsurer(context, input) {
    const claim = requireClaim(context);
    const { data } = context;
    if (insurerState(data) !== "NOT_SUBMITTED") throw new ActionError(409, "This claim has already been submitted.");
    delete data.notices;
    const snapshot = { hasClaim: true, claimClosed: claim.isClosed, data, files: context.files };
    if (patientStage(snapshot) !== "VERIFIED") throw new ActionError(409, "Verify the patient's government ID and policy card first (stage 1).");
    if (hospitalStage(snapshot) !== "COMPLETE") throw new ActionError(409, "Verify the diagnosis report, clinical notes and itemized bill first (stage 2).");

    if (input.send) {
      const uhid = mailSubject(context).uhid;
      const chosen = input.extraFileIds as string[];
      // Verified hospital documents and the policy card go, with the ID card unless it was left out.
      // An ID card is recognised however it is labelled. Anything else from stage 1 has to be chosen.
      const files = context.files.filter((file) => file.verified && (file.stage === 1 || file.stage === 2) && (isIdCard(file, uhid)
        ? input.includeGovId
        : file.stage === 2 || file.kind === "POLICY_CARD" || chosen.includes(file._id)));
      const mail = insurerSubmissionMail(mailSubject(context), {
        claimedAmount: input.claimedAmount,
        diagnosis: data.fields?.["2"]?.diagnosis || claim.encounter.diagnosis,
        documents: files.map((file) => file.originalName),
        note: input.note,
      });
      await deliver(context, { to: input.to ?? "", recipientType: "INSURER", purpose: "claim submission", stage: 3, files, ...mail });
    }
    data.insurer = {
      state: "SUBMITTED",
      submittedAt: new Date().toISOString(),
      submittedTo: input.to || undefined,
      method: input.send ? "EMAIL" : "MANUAL",
      claimedAmount: input.claimedAmount,
      history: history(data.insurer, input.send ? "Claim sent to insurer" : "Claim marked as sent", input.note),
    };
    claim.stage = WorkflowStage.SUBMIT_CLAIM;
    claim.stageData = { ...claim.stageData, submitClaim: { claimedAmount: input.claimedAmount, claimSubmissionRef: context.journey.tag } };
    await saveClaim(claim, context.client);
  },

  async decide(context, input) {
    const insurer = context.data.insurer;
    if (!insurer || !["SUBMITTED", "QUERY", "REPLIED"].includes(insurer.state)) {
      throw new ActionError(409, "A decision can only be recorded while the claim is with the insurer.");
    }
    if (input.decision === "QUERY") {
      if (!input.reason) throw new ActionError(400, "Describe what the insurer is asking for.");
      context.data.insurer = { ...insurer, state: "QUERY", queryNote: input.reason, suggestion: undefined, history: history(insurer, "Insurer raised a query", input.reason) };
      return;
    }
    // A new decision is told to the patient afresh.
    delete context.data.notices;
    const claimed = insurer.claimedAmount;
    if (input.decision !== "REJECTED" && !input.approvedAmount) throw new ActionError(400, "Enter the approved amount.");
    if (input.decision !== "APPROVED" && !input.reason) throw new ActionError(400, "Enter the reason given by the insurer.");
    if (input.decision === "PARTIAL" && claimed !== undefined && input.approvedAmount! >= claimed) {
      throw new ActionError(400, "A partial approval must be less than the claimed amount.");
    }
    context.data.insurer = {
      ...insurer,
      state: input.decision,
      approvedAmount: input.decision === "REJECTED" ? undefined : input.approvedAmount,
      reference: input.reference || insurer.reference,
      reason: input.decision === "APPROVED" ? undefined : input.reason,
      decidedAt: new Date().toISOString(),
      suggestion: undefined,
      history: history(insurer, { APPROVED: "Approved", PARTIAL: "Partially approved", REJECTED: "Rejected" }[input.decision], input.reason),
    };
    delete context.data.denial;
  },

  async sendNotice(context, input) {
    if (input.kind === "settlement" && input.fileIds && context.data.collection) {
      settlementFiles(context, input.fileIds);
      context.data.collection.noticeFileIds = input.fileIds;
    }
    await emailPatient(context, input.kind as NoticeKind);
  },

  async holdJourney(context, input) {
    const stage = reviewing(context);
    context.data.hold = { reason: input.reason as string, at: new Date().toISOString(), by: context.user.name, stage };
  },

  async resumeJourney(context) {
    if (!context.data.hold) throw new ActionError(409, "This journey is not on hold.");
    reviewing(context);
    delete context.data.hold;
  },

  async rejectJourney(context, input) {
    reviewing(context);
    const { data } = context;
    data.rejection = { reason: input.reason as string, at: new Date().toISOString(), by: context.user.name };
    delete data.hold;
    // A claim already created for it is closed as well. Nobody is emailed.
    if (context.claim) {
      const claim = context.claim;
      claim.isClosed = true;
      claim.closedAt = new Date();
      claim.stage = WorkflowStage.SETTLE_CLOSE;
      claim.stageData = { ...claim.stageData, settleClose: { settledAmount: 0, deductions: 0, settlementRef: "Rejected at review" } };
      await saveClaim(claim, context.client);
    }
  },

  async dismissSuggestion(context) {
    if (context.data.insurer) delete context.data.insurer.suggestion;
  },

  async queryReply(context, input) {
    const insurer = context.data.insurer;
    if (!insurer || insurer.state !== "QUERY") throw new ActionError(409, "There is no open insurer query to answer.");
    if (input.send) {
      const files = context.files.filter((file) => input.fileIds.includes(file._id));
      if (files.length !== input.fileIds.length) throw new ActionError(400, "A selected document is no longer on this journey.");
      const previous = [...await listJourneyEmails(context.journey._id)].reverse().find((item) => item.senderType === "INSURER");
      const mail = queryReplyMail(mailSubject(context), input.note, files.map((file) => file.originalName));
      await deliver(context, {
        to: input.to || insurer.submittedTo || "",
        recipientType: "INSURER",
        purpose: "reply to the insurer's query",
        stage: 3,
        files,
        thread: previous ? { threadId: previous.threadId, rfcMessageId: previous.rfcMessageId, subject: previous.subject } : undefined,
        ...mail,
      });
    }
    context.data.insurer = {
      ...insurer,
      state: "REPLIED",
      submittedTo: insurer.submittedTo || input.to || undefined,
      repliedAt: new Date().toISOString(),
      suggestion: undefined,
      history: history(insurer, input.send ? "Query reply sent" : "Query reply marked as sent", input.note),
    };
  },

  async resubmit(context) {
    const insurer = context.data.insurer;
    if (!insurer || insurer.state !== "REJECTED") throw new ActionError(409, "Only a rejected claim can be reopened for resubmission.");
    context.data.insurer = { state: "NOT_SUBMITTED", submittedTo: insurer.submittedTo, history: history(insurer, "Reopened for resubmission") };
    delete context.data.denial;
  },

  async recordPayment(context, input) {
    requireClaim(context);
    const state = insurerState(context.data);
    if (state !== "APPROVED" && state !== "PARTIAL") throw new ActionError(409, "A payment can only be recorded after the insurer approves the claim.");
    context.data.payment = { ...input, recordedAt: new Date().toISOString() } as NonNullable<JourneyData["payment"]>;
  },

  async requestPayment(context, input) {
    requireClaim(context);
    const { data } = context;
    const state = insurerState(data);
    if (state !== "APPROVED" && state !== "PARTIAL") throw new ActionError(409, "Payment can only be requested after the insurer approves the claim.");
    if (data.payment) throw new ActionError(409, "The insurer's payment is already recorded.");
    const to = input.to || data.paymentRequest?.requestedTo || data.insurer?.submittedTo || "";
    const previous = [...await listJourneyEmails(context.journey._id)].reverse().find((item) => item.senderType === "INSURER");
    const followUp = Boolean(data.paymentRequest);
    const mail = paymentRequestMail(mailSubject(context), { approved: data.insurer?.approvedAmount, reference: data.insurer?.reference, followUp });
    await deliver(context, {
      to,
      recipientType: "INSURER",
      purpose: followUp ? "payment follow-up" : "payment request",
      stage: 4,
      thread: previous ? { threadId: previous.threadId, rfcMessageId: previous.rfcMessageId, subject: previous.subject } : undefined,
      ...mail,
    });
    data.paymentRequest = { requestedAt: new Date().toISOString(), requestedTo: to, count: (data.paymentRequest?.count ?? 0) + 1 };
  },

  async notifyDenial(context, input) {
    const { data } = context;
    const state = insurerState(data);
    if (state !== "REJECTED" && state !== "PARTIAL") throw new ActionError(409, "There is no denial to notify.");
    const to = input.to || patientEmailOf(context.journey, context.patient) || "";
    if (input.send) {
      const mail = denialNoticeMail(mailSubject(context), {
        partial: state === "PARTIAL",
        reason: data.insurer?.reason ?? "Not stated",
        payable: input.payableAmount,
        approved: data.insurer?.approvedAmount,
        claimed: data.insurer?.claimedAmount,
      });
      await deliver(context, { to, recipientType: "PATIENT", purpose: state === "PARTIAL" ? "partial approval and amount payable notice" : "claim denial notice", stage: 5, ...mail });
    }
    data.denial = { notifiedAt: new Date().toISOString(), notifiedTo: to || undefined, method: input.send ? "EMAIL" : "MANUAL", payableAmount: input.payableAmount };
    delete data.notices?.rejection;
  },

  async markCollected(context, input) {
    const claim = requireClaim(context);
    const { data } = context;
    const state = insurerState(data);
    if (state !== "APPROVED" && state !== "PARTIAL" && state !== "REJECTED") throw new ActionError(409, "Record the insurer's decision first.");
    if (state !== "REJECTED" && !data.payment) throw new ActionError(409, "Record the insurer's payment and UTR first (stage 4).");
    if (state !== "APPROVED" && !data.denial?.notifiedAt) throw new ActionError(409, "Notify the patient of the denial first (stage 5).");
    const balance = patientBalance(data) ?? 0;
    const patientAmount = input.patientAmount ?? 0;
    if (state === "REJECTED" && patientAmount <= 0) throw new ActionError(400, "Enter the amount collected from the patient.");
    if (state === "PARTIAL" && input.patientAmount === undefined) throw new ActionError(400, "Enter the amount collected from the patient.");
    if (patientAmount > 0 && !input.receiptNo) throw new ActionError(400, "Enter the receipt number for the patient payment.");
    if (state !== "APPROVED" && patientAmount + 0.01 < balance && !input.notes) {
      throw new ActionError(400, "Less than the payable balance was collected. Add a note explaining the difference.");
    }

    const at = new Date();
    data.collection = {
      outcome: state === "APPROVED" ? "SETTLED_INSURANCE" : "COLLECTED_PATIENT",
      insuranceAmount: data.payment?.amount,
      patientAmount: patientAmount > 0 ? patientAmount : undefined,
      utr: data.payment?.utr,
      receiptNo: input.receiptNo || undefined,
      notes: input.notes || undefined,
      at: at.toISOString(),
      ...(state === "APPROVED" && input.noticeFileIds.length ? { noticeFileIds: settlementFiles(context, input.noticeFileIds).map((file) => file._id) } : {}),
    };
    const settled = data.payment?.amount ?? 0;
    claim.isClosed = true;
    claim.closedAt = at;
    claim.stage = WorkflowStage.SETTLE_CLOSE;
    claim.stageData = {
      ...claim.stageData,
      settleClose: {
        settledAmount: settled,
        deductions: Math.max((data.insurer?.claimedAmount ?? settled) - settled, 0),
        settlementRef: data.payment?.utr || input.receiptNo || "",
      },
    };
    await saveClaim(claim, context.client);
  },
};

export async function runAction(user: AuthenticatedUser, journeyId: string, name: ActionName, body: unknown): Promise<void> {
  if (!canEditStage(user.role, actionStages[name])) throw new ActionError(403, "Your role can view this stage but cannot update it.");
  const parsed = schemas[name].safeParse(body ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ActionError(400, `Check the ${issue.path.join(".") || "details"} entered: ${issue.message}`);
  }

  // The journey stays locked while mail is sent, so a double click cannot send twice.
  const notice = await transaction(async (client): Promise<NoticeKind | undefined> => {
    const journey = await findJourney(journeyId, user.hospitalId, { client, lock: true });
    if (!journey) throw new ActionError(404, "Journey not found");
    const claim = journey.claimId ? await findTenantClaim(journey.claimId, user.hospitalId, { client, lock: true }) ?? undefined : undefined;
    const patient = journey.patientId ? await findTenantPatient(journey.patientId, user.hospitalId) ?? undefined : undefined;
    const files = await listFiles([journey._id], client);
    const data: JourneyData = structuredClone(journey.data);
    const closed = deriveJourney({ hasClaim: Boolean(claim), claimClosed: Boolean(claim?.isClosed), data, files }).closed;
    if (closed && name !== "setPatientEmail" && name !== "sendNotice") throw new ActionError(409, "This journey is complete.");
    if (journey.data.hold && !["resumeJourney", "rejectJourney", "setPatientEmail"].includes(name)) throw new ActionError(409, "This journey is on hold. Resume it first.");

    const context: Context = { user, journey, data, claim, patient, files, client };
    await (handlers[name] as (context: Context, input: unknown) => Promise<void>)(context, parsed.data);
    await saveJourneyData(journey._id, context.data, client);
    await recordAuditEvent(user, journey.claimId ?? journey._id, `JOURNEY_${name.replace(/[A-Z]/g, "_$&").toUpperCase()}`, {
      stage: actionStages[name],
      ...("send" in (parsed.data as object) ? { emailed: (parsed.data as { send: boolean }).send } : {}),
    }, client);
    return noticeDue(name, parsed.data as { decision?: string }, context.data);
  });
  // Sent after the step is saved, so that a mail problem never loses a decision or a settlement.
  if (notice) await sendAutomatically(user, journeyId, notice);
}

function noticeDue(name: ActionName, input: { decision?: string }, data: JourneyData): NoticeKind | undefined {
  if (name === "decide") return input.decision === "APPROVED" ? "approval" : input.decision === "REJECTED" ? "rejection" : undefined;
  return name === "markCollected" && data.collection?.outcome === "SETTLED_INSURANCE" ? "settlement" : undefined;
}

/** Tries the patient's email and, when it cannot be sent, records why so that it can be sent again. */
async function sendAutomatically(user: AuthenticatedUser, journeyId: string, kind: NoticeKind): Promise<void> {
  try {
    await runAction(user, journeyId, "sendNotice", { kind });
  } catch (error) {
    const expected = error instanceof ActionError || error instanceof MailSendError;
    if (!expected) console.error("A patient notice could not be sent", error instanceof Error ? error.message : error);
    await transaction(async (client) => {
      const journey = await findJourney(journeyId, user.hospitalId, { client, lock: true });
      if (!journey || journey.data.notices?.[kind]?.status === "SENT") return;
      const message = expected ? (error as Error).message : "The email could not be sent.";
      await saveJourneyData(journey._id, { ...journey.data, notices: { ...journey.data.notices, [kind]: { status: "FAILED", at: new Date().toISOString(), message } } }, client);
    }).catch((failure: unknown) => console.error("A failed patient notice could not be recorded", failure instanceof Error ? failure.message : failure));
  }
}
