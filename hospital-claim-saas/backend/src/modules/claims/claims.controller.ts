import type { Request, Response, NextFunction } from "express";
import { unlink } from "fs/promises";
import path from "path";
import { z } from "zod";
import { transaction } from "../../config/db";
import {
  countClaimsByStage,
  findTenantClaim,
  insertClaim,
  listTenantClaims,
  saveClaim,
  type ClaimDocumentRecord,
  type ClaimRecord,
} from "../../repositories/claim.repository";
import { findTenantPatient, listUnclaimedPatients } from "../../repositories/patient.repository";
import { isId, newId, userSummaries } from "../../repositories/shared";
import { UserRole, WorkflowStage, WORKFLOW_STAGES } from "../../types/workflow.types";
import { claimUploadsDirectory, storedFileName } from "../../middleware/upload.middleware";
import { deleteClaimFile, findClaimFile, insertClaimFile } from "../../repositories/claimFile.repository";
import { deleteStepRecord, findStepRecord, upsertStepRecord } from "../../repositories/stepRecord.repository";
import { canEditStep, groupFields, isStepKey, statusForFields, stepGroups, stepKeys } from "../../services/journeySteps";
import { recordAuditEvent } from "../audit/audit.service";
import { getPatientClaimJourneys, type JourneyViewStatus } from "../../services/journey.service";

const nonEmptyString = z.string().trim().min(1);
const nonNegativeNumber = z.number().finite().nonnegative();
const patientIdentifier = nonEmptyString;
const newClaimSchema = z.object({
  patientRecordId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  registration: z.object({
    consentSigned: z.literal(true),
    idProofType: nonEmptyString,
  }).strict(),
  patient: z.object({
    name: nonEmptyString,
    patientId: patientIdentifier,
    dateOfBirth: z.string().date().optional(),
    address: z.string().trim().max(500).optional(),
    age: z.number().int().min(0).max(130).optional(),
    gender: z.enum(["FEMALE", "MALE", "OTHER", "PREFER_NOT_TO_SAY"]).optional(),
  }).strict(),
  encounter: z.object({
    admissionDate: z.string().date(),
    wardDepartment: z.string().trim().optional(),
    diagnosis: z.string().trim().optional(),
    estimatedAmount: nonNegativeNumber,
  }).strict(),
  policy: z.object({
    insurer: z.string().trim().optional(),
    tpa: z.string().trim().optional(),
    policyNumber: z.string().trim(),
  }).strict().refine((policy) => Boolean(policy.insurer || policy.tpa), {
    message: "An insurer or TPA name is required",
    path: ["insurer"],
  }),
}).strict();

const stageDataSchemas = {
  [WorkflowStage.REGISTER]: z.object({
    consentSigned: z.literal(true),
    idProofType: nonEmptyString,
    insurerName: nonEmptyString,
    tpaName: nonEmptyString,
    policyNumber: nonEmptyString,
  }).strict(),
  [WorkflowStage.ASSESS_VERIFY]: z.object({
    diagnosis: nonEmptyString,
    idProofType: nonEmptyString.optional(),
    insurerName: z.string().trim().optional(),
    tpaName: z.string().trim().optional(),
    policyNumber: z.string().trim().optional(),
    estimatedAmount: nonNegativeNumber.optional(),
    treatmentPlan: nonEmptyString,
    eligibilityVerified: z.boolean(),
    networkHospital: z.boolean(),
    coverageLimit: nonNegativeNumber,
  }).strict(),
  [WorkflowStage.PRE_AUTHORIZE]: z.object({
    diagnosis: nonEmptyString,
    clinicalJustification: nonEmptyString,
    estimatedCost: nonNegativeNumber,
    preAuthStatus: z.enum(["PENDING", "APPROVED", "DENIED"]),
    approvedAmount: nonNegativeNumber.optional(),
    preAuthRefNumber: z.string().trim().optional(),
  }).strict().superRefine((data, context) => {
    if (data.preAuthStatus === "APPROVED") {
      if (data.approvedAmount === undefined) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["approvedAmount"], message: "Approval amount is required when pre-authorization is approved" });
      }
      if (!data.preAuthRefNumber) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["preAuthRefNumber"], message: "Reference number is required when pre-authorization is approved" });
      }
    }
  }),
  [WorkflowStage.TREAT_MONITOR]: z.object({
    diagnosis: nonEmptyString,
    clinicalNotes: nonEmptyString,
    estimatedCost: nonNegativeNumber,
    enhancementRequested: z.boolean(),
    enhancementAmount: nonNegativeNumber.optional(),
  }).strict().superRefine((data, context) => {
    if (data.enhancementRequested && data.enhancementAmount === undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["enhancementAmount"], message: "Enhancement amount is required when an enhancement is requested" });
    }
  }),
  [WorkflowStage.DISCHARGE]: z.object({
    diagnosis: nonEmptyString,
    dischargeSummary: nonEmptyString,
    finalBillAmount: nonNegativeNumber,
    finalCashlessApproved: nonNegativeNumber,
    patientPayableShare: nonNegativeNumber,
  }).strict(),
  [WorkflowStage.SUBMIT_CLAIM]: z.object({
    claimedAmount: nonNegativeNumber,
    claimSubmissionRef: nonEmptyString,
    additionalEvidenceNotes: z.string().trim().optional(),
    insurerQueryNote: z.string().trim().optional(),
  }).strict(),
  [WorkflowStage.SETTLE_CLOSE]: z.object({
    settledAmount: nonNegativeNumber,
    deductions: nonNegativeNumber,
    settlementRef: nonEmptyString,
    followUpDate: z.string().date().optional(),
  }).strict(),
};

const stageDataPaths: Record<WorkflowStage, string> = {
  [WorkflowStage.REGISTER]: "register",
  [WorkflowStage.ASSESS_VERIFY]: "assessVerify",
  [WorkflowStage.PRE_AUTHORIZE]: "preAuthorize",
  [WorkflowStage.TREAT_MONITOR]: "treatMonitor",
  [WorkflowStage.DISCHARGE]: "discharge",
  [WorkflowStage.SUBMIT_CLAIM]: "submitClaim",
  [WorkflowStage.SETTLE_CLOSE]: "settleClose",
};

const stageRoles: Record<WorkflowStage, readonly UserRole[]> = {
  [WorkflowStage.REGISTER]: [UserRole.FRONT_DESK, UserRole.CLINICAL, UserRole.TPA_DESK],
  [WorkflowStage.ASSESS_VERIFY]: [UserRole.CLINICAL, UserRole.TPA_DESK],
  [WorkflowStage.PRE_AUTHORIZE]: [UserRole.CLINICAL, UserRole.TPA_DESK],
  [WorkflowStage.TREAT_MONITOR]: [UserRole.CLINICAL, UserRole.TPA_DESK],
  [WorkflowStage.DISCHARGE]: [UserRole.CLINICAL, UserRole.TPA_DESK, UserRole.FRONT_DESK],
  [WorkflowStage.SUBMIT_CLAIM]: [UserRole.TPA_DESK],
  [WorkflowStage.SETTLE_CLOSE]: [UserRole.TPA_DESK],
};

const documentTypes = [
  "ID_PROOF",
  "POLICY_CARD",
  "CLINICAL_REPORT",
  "PRE_AUTH_LETTER",
  "DISCHARGE_SUMMARY",
  "FINAL_BILL",
  "OTHER",
] as const;

const documentTypeSchema = z.enum(documentTypes);

/** Journey map steps a document can be attached to. */
const journeyStepSchema = z.enum(stepKeys).optional();

function toIsoDate(date: string): string {
  return new Date(`${date}T00:00:00.000Z`).toISOString();
}

/** Claims still marked as registration are presented at the assessment stage. */
function withEffectiveStage<T extends Pick<ClaimRecord, "stage">>(claim: T): T {
  return claim.stage === WorkflowStage.REGISTER ? { ...claim, stage: WorkflowStage.ASSESS_VERIFY } : claim;
}

function isOnHold(stage: WorkflowStage, data: Record<string, unknown>): boolean {
  if (stage === WorkflowStage.ASSESS_VERIFY) return data.eligibilityVerified !== true;
  if (stage === WorkflowStage.PRE_AUTHORIZE) return data.preAuthStatus !== "APPROVED";
  return false;
}

/** Copies the fields that a completed stage also updates on the claim itself. */
function applyStageData(claim: ClaimRecord, stage: WorkflowStage, parsed: unknown): void {
  if (stage === WorkflowStage.REGISTER) {
    const data = parsed as z.infer<typeof stageDataSchemas[WorkflowStage.REGISTER]>;
    claim.policy = { ...claim.policy, insurer: data.insurerName, tpa: data.tpaName, policyNumber: data.policyNumber };
  } else if (stage === WorkflowStage.ASSESS_VERIFY) {
    const data = parsed as z.infer<typeof stageDataSchemas[WorkflowStage.ASSESS_VERIFY]>;
    if (data.insurerName !== undefined) claim.policy.insurer = data.insurerName;
    if (data.tpaName !== undefined) claim.policy.tpa = data.tpaName;
    if (data.policyNumber !== undefined) claim.policy.policyNumber = data.policyNumber;
    if (data.estimatedAmount !== undefined) claim.encounter.estimatedAmount = data.estimatedAmount;
  } else if (stage === WorkflowStage.PRE_AUTHORIZE) {
    const data = parsed as z.infer<typeof stageDataSchemas[WorkflowStage.PRE_AUTHORIZE]>;
    claim.encounter.diagnosis = data.diagnosis;
    claim.encounter.estimatedAmount = data.estimatedCost;
  } else if (stage === WorkflowStage.TREAT_MONITOR) {
    const data = parsed as z.infer<typeof stageDataSchemas[WorkflowStage.TREAT_MONITOR]>;
    claim.encounter.diagnosis = data.diagnosis;
    claim.encounter.estimatedAmount = data.estimatedCost;
  } else if (stage === WorkflowStage.DISCHARGE) {
    const data = parsed as z.infer<typeof stageDataSchemas[WorkflowStage.DISCHARGE]>;
    claim.encounter.diagnosis = data.diagnosis;
  }
}

function routeParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

async function removeUpload(fileName: string): Promise<void> {
  if (path.basename(fileName) !== fileName) {
    throw new Error("Stored document filename is invalid");
  }
  await unlink(path.join(claimUploadsDirectory, fileName)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

export async function listClaims(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claims = await listTenantClaims(req.user!.hospitalId);
    res.json(claims.map(withEffectiveStage));
  } catch (error) {
    next(error);
  }
}

export async function getClaimJourneys(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const requestedStatus = req.query.status;
    if (
      requestedStatus !== undefined &&
      requestedStatus !== "active" &&
      requestedStatus !== "completed"
    ) {
      res.status(400).json({ message: "status must be either active or completed" });
      return;
    }

    const status: JourneyViewStatus = requestedStatus === "completed" ? "completed" : "active";
    const journeys = await getPatientClaimJourneys(req.user!, status);
    res.json({ journeys });
  } catch (error) {
    next(error);
  }
}

export async function createClaim(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsedBody = newClaimSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({
        message: "Claim details are invalid",
        errors: parsedBody.error.flatten(),
      });
      return;
    }

    const { patient, encounter, policy, patientRecordId, registration } = parsedBody.data;
    if (patientRecordId) {
      const patientRecord = await findTenantPatient(patientRecordId, req.user!.hospitalId);
      if (!patientRecord) {
        res.status(404).json({ message: "Registered patient not found" });
        return;
      }
      if (patient.patientId !== patientRecord.uhid || patient.name !== patientRecord.fullName) {
        res.status(400).json({ message: "Claim patient details do not match the selected patient record" });
        return;
      }
    }
    const claim = await insertClaim({
      hospitalId: req.user!.hospitalId,
      createdBy: req.user!.userId,
      patientRecordId,
      patient: {
        ...patient,
        name: patient.name,
        ...(patient.dateOfBirth ? { dateOfBirth: toIsoDate(patient.dateOfBirth) } : {}),
      },
      encounter: {
        ...encounter,
        admissionDate: toIsoDate(encounter.admissionDate),
      },
      policy,
      stage: WorkflowStage.ASSESS_VERIFY,
      stageHistory: [
        {
          stage: WorkflowStage.REGISTER,
          completedAt: new Date(),
        },
      ],
      stageData: {
        register: {
          consentSigned: registration.consentSigned,
          idProofType: registration.idProofType,
          insurerName: policy.insurer ?? "",
          tpaName: policy.tpa ?? "",
          policyNumber: policy.policyNumber,
        },
      },
    });
    await recordAuditEvent(req.user!, claim._id, "CLAIM_CREATED", { stage: claim.stage });
    res.status(201).json(claim);
  } catch (error) {
    next(error);
  }
}

export async function getClaim(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    if (!isId(claimId)) {
      res.status(400).json({ message: "Invalid claim identifier" });
      return;
    }
    const claim = await findTenantClaim(claimId, req.user!.hospitalId);
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    const uploaders = await userSummaries(claim.documents.map((document) => document.uploadedBy));
    res.json(withEffectiveStage({
      ...claim,
      documents: claim.documents.map((document) => ({
        ...document,
        uploadedBy: uploaders.get(document.uploadedBy) ?? null,
      })),
    }));
  } catch (error) {
    next(error);
  }
}

export async function advanceClaim(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    if (!isId(claimId)) {
      res.status(400).json({ message: "Invalid claim identifier" });
      return;
    }
    const result = await transaction(async (client): Promise<{ status: number; body: unknown }> => {
      const claim = await findTenantClaim(claimId, req.user!.hospitalId, { client, lock: true });
      if (!claim) return { status: 404, body: { message: "Claim not found" } };

      const activeStage = claim.stage === WorkflowStage.REGISTER ? WorkflowStage.ASSESS_VERIFY : claim.stage;
      const currentIndex = WORKFLOW_STAGES.indexOf(activeStage);
      const nextStage = WORKFLOW_STAGES[currentIndex + 1];
      const isFinalStage = currentIndex === WORKFLOW_STAGES.length - 1;
      const isClosing = isFinalStage && req.body?.stage === activeStage;
      if (currentIndex < 0 || (isFinalStage ? !isClosing : req.body?.stage !== nextStage)) {
        return { status: 400, body: { message: "Claims can only advance to the next workflow stage" } };
      }
      if (claim.isClosed) {
        return { status: 409, body: { message: "This claim has already been settled and closed" } };
      }

      const actor = req.user!;
      if (actor.role !== UserRole.ADMIN && !stageRoles[activeStage].includes(actor.role)) {
        return {
          status: 403,
          body: {
            message: `The ${activeStage} stage can only be completed by: ${stageRoles[activeStage].join(", ")}`,
            allowedRoles: stageRoles[activeStage],
          },
        };
      }

      const parsedData = stageDataSchemas[activeStage].safeParse(req.body?.data);
      if (!parsedData.success) {
        return { status: 400, body: { message: "Stage data validation failed", errors: parsedData.error.flatten() } };
      }
      const note = req.body?.note;
      if (note !== undefined && (typeof note !== "string" || note.length > 2000)) {
        return { status: 400, body: { message: "Stage note must be a string of 2000 characters or fewer" } };
      }

      const previousStage = claim.stage;
      const data: Record<string, unknown> = { ...parsedData.data };
      if (typeof data.followUpDate === "string") data.followUpDate = toIsoDate(data.followUpDate);
      claim.stageData = { ...claim.stageData, [stageDataPaths[activeStage]]: data };
      applyStageData(claim, activeStage, parsedData.data);

      // A stage that fails its gate keeps what was entered, but the claim does not move forward.
      if (isOnHold(activeStage, data)) {
        claim.statusNote = typeof note === "string" ? note.trim() : undefined;
        const held = await saveClaim(claim, client);
        await recordAuditEvent(actor, held._id, "STAGE_ON_HOLD", {
          stage: activeStage,
          eligibilityVerified: data.eligibilityVerified,
          preAuthStatus: data.preAuthStatus,
          note: held.statusNote,
        }, client);
        return { status: 200, body: held };
      }

      const recordStage = (stage: WorkflowStage, completedAt: Date) => {
        if (!claim.stageHistory.some((entry) => entry.stage === stage)) {
          claim.stageHistory.push({ stage, completedAt });
        }
      };
      if (isClosing) {
        claim.isClosed = true;
        claim.closedAt = new Date();
        recordStage(WorkflowStage.SETTLE_CLOSE, claim.closedAt);
      } else {
        if (activeStage === WorkflowStage.ASSESS_VERIFY && previousStage === WorkflowStage.REGISTER) {
          recordStage(WorkflowStage.REGISTER, new Date());
        }
        recordStage(activeStage, new Date());
        claim.stage = nextStage;
      }
      claim.statusNote = typeof note === "string" ? note.trim() : undefined;
      const saved = await saveClaim(claim, client);
      await recordAuditEvent(actor, saved._id, isClosing ? "CLAIM_SETTLED_CLOSED" : "STAGE_CHANGED", {
        from: previousStage,
        to: saved.stage,
        note: saved.statusNote,
        isClosed: saved.isClosed,
      }, client);
      return { status: 200, body: saved };
    });
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
}

export async function uploadClaimDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    if (!isId(claimId)) {
      res.status(400).json({ message: "Invalid claim identifier" });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ message: "A document file is required" });
      return;
    }

    const parsedType = documentTypeSchema.safeParse(req.body?.docType);
    if (!parsedType.success) {
      res.status(400).json({ message: "A valid document type is required" });
      return;
    }
    const parsedStep = journeyStepSchema.safeParse(req.body?.journeyStep);
    if (!parsedStep.success) {
      res.status(400).json({ message: "Unknown journey step" });
      return;
    }
    if (parsedStep.data && !canEditStep(req.user!.role, parsedStep.data)) {
      res.status(403).json({ message: "Your role can view this step but cannot upload to it" });
      return;
    }

    const uploadedDocument = await transaction(async (client) => {
      const claim = await findTenantClaim(claimId, req.user!.hospitalId, { client, lock: true });
      if (!claim) return null;
      const document: ClaimDocumentRecord = {
        _id: newId(),
        fileName: storedFileName(file.mimetype),
        originalName: path.basename(file.originalname).slice(0, 255),
        mimeType: file.mimetype,
        size: file.size,
        docType: parsedType.data,
        ...(parsedStep.data ? { journeyStep: parsedStep.data } : {}),
        source: "OPERATOR",
        stage: claim.stage,
        uploadedBy: req.user!.userId,
        uploadedAt: new Date(),
      };
      claim.documents.push(document);
      await saveClaim(claim, client);
      await insertClaimFile(document._id, claim._id, file.buffer, client);
      await recordAuditEvent(req.user!, claim._id, "DOCUMENT_UPLOADED", {
        documentId: document._id,
        originalName: document.originalName,
        docType: document.docType,
        stage: document.stage,
        journeyStep: document.journeyStep,
      }, client);
      return document;
    });
    if (!uploadedDocument) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    res.status(201).json(uploadedDocument);
  } catch (error) {
    next(error);
  }
}

export async function deleteClaimDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    const documentId = routeParam(req.params.docId);
    if (!isId(claimId) || !isId(documentId)) {
      res.status(400).json({ message: "Invalid claim or document identifier" });
      return;
    }
    const missing = await transaction(async (client) => {
      const claim = await findTenantClaim(claimId, req.user!.hospitalId, { client, lock: true });
      if (!claim) return "Claim not found";
      const document = claim.documents.find((item) => item._id === documentId);
      if (!document) return "Document not found";

      await deleteClaimFile(document._id, claim._id, client);
      await removeUpload(document.fileName);
      claim.documents = claim.documents.filter((item) => item._id !== documentId);
      await saveClaim(claim, client);
      await recordAuditEvent(req.user!, claim._id, "DOCUMENT_DELETED", {
        documentId: document._id,
        originalName: document.originalName,
        docType: document.docType,
        stage: document.stage,
      }, client);
      return null;
    });
    if (missing) {
      res.status(404).json({ message: missing });
      return;
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

export async function downloadClaimDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    const documentId = routeParam(req.params.docId);
    if (!isId(claimId) || !isId(documentId)) {
      res.status(400).json({ message: "Invalid claim or document identifier" });
      return;
    }
    const claim = await findTenantClaim(claimId, req.user!.hospitalId);
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    const document = claim.documents.find((item) => item._id === documentId);
    if (!document) {
      res.status(404).json({ message: "Document not found" });
      return;
    }
    const content = await findClaimFile(document._id, claim._id);
    if (!content && path.basename(document.fileName) !== document.fileName) {
      res.status(500).json({ message: "Stored document filename is invalid" });
      return;
    }

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", req.query.inline === "true" ? "inline" : "attachment");
    res.type(document.mimeType);
    if (content) {
      res.send(content);
      return;
    }
    res.sendFile(path.join(claimUploadsDirectory, document.fileName), (error) => {
      if (error) res.status(404).json({ message: "The stored file is no longer available" });
    });
  } catch (error) {
    next(error);
  }
}

export async function stageCounts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const counts = await countClaimsByStage(req.user!.hospitalId);
    const awaitingCount = (await listUnclaimedPatients(req.user!.hospitalId, false)).length;
    const registerCount = counts.find((item) => item._id === WorkflowStage.REGISTER);
    if (registerCount) registerCount.count = 0;
    if (awaitingCount > 0) counts.push({ _id: WorkflowStage.REGISTER, count: awaitingCount, closedCount: 0 });
    res.json(counts);
  } catch (error) {
    next(error);
  }
}

const stepRecordSchema = z.object({
  documentId: z.string().regex(/^[a-f\d]{24}$/i),
  fields: z.record(z.string().trim().max(1000)),
  rawText: z.string().max(30000).default(""),
}).strict();

export async function getStepDetail(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    const stepKey = routeParam(req.params.stepKey);
    if (!isId(claimId) || !isStepKey(stepKey)) {
      res.status(400).json({ message: "Invalid claim or journey step" });
      return;
    }
    const claim = await findTenantClaim(claimId, req.user!.hospitalId);
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    const documents = claim.documents.filter((document) => document.journeyStep === stepKey);
    const record = await findStepRecord(claim._id, stepKey);
    const people = await userSummaries([...documents.map((document) => document.uploadedBy), ...(record ? [record.savedBy] : [])]);
    res.json({
      canEdit: canEditStep(req.user!.role, stepKey),
      documents: documents.map((document) => ({
        ...document,
        source: document.source ?? "OPERATOR",
        uploadedBy: people.get(document.uploadedBy) ?? null,
      })),
      record: record ? { ...record, savedBy: people.get(record.savedBy) ?? null } : null,
    });
  } catch (error) {
    next(error);
  }
}

export async function saveStepDetail(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    const stepKey = routeParam(req.params.stepKey);
    if (!isId(claimId) || !isStepKey(stepKey)) {
      res.status(400).json({ message: "Invalid claim or journey step" });
      return;
    }
    if (!canEditStep(req.user!.role, stepKey)) {
      res.status(403).json({ message: "Your role can view this step but cannot update it" });
      return;
    }
    const parsed = stepRecordSchema.safeParse(req.body);
    const allowed = groupFields[stepGroups[stepKey]];
    if (!parsed.success || Object.keys(parsed.data.fields).some((key) => !allowed.includes(key))) {
      res.status(400).json({ message: "Step details are invalid" });
      return;
    }
    const fields = Object.fromEntries(Object.entries(parsed.data.fields).filter(([, value]) => value !== ""));

    const result = await transaction(async (client) => {
      const claim = await findTenantClaim(claimId, req.user!.hospitalId, { client, lock: true });
      if (!claim) return { status: 404, body: { message: "Claim not found" } };
      const document = claim.documents.find((item) => item._id === parsed.data.documentId && item.journeyStep === stepKey);
      if (!document) return { status: 404, body: { message: "The document for this step was not found" } };
      // Only this step on this track is updated; the claim's workflow stage is left unchanged.
      const record = await upsertStepRecord(claim._id, {
        stepKey,
        documentId: document._id,
        fields,
        rawText: parsed.data.rawText,
        source: document.source ?? "OPERATOR",
        status: statusForFields(fields),
        savedBy: req.user!.userId,
      }, client);
      await recordAuditEvent(req.user!, claim._id, "STEP_DETAILS_SAVED", {
        journeyStep: stepKey,
        documentId: document._id,
        status: record.status,
      }, client);
      return { status: 200, body: record };
    });
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
}

/** Detaches a file from a journey step. The file itself stays in the claim's document vault. */
export async function unlinkStepDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    const stepKey = routeParam(req.params.stepKey);
    const documentId = routeParam(req.params.docId);
    if (!isId(claimId) || !isId(documentId) || !isStepKey(stepKey)) {
      res.status(400).json({ message: "Invalid claim, journey step or document" });
      return;
    }
    if (!canEditStep(req.user!.role, stepKey)) {
      res.status(403).json({ message: "Your role can view this step but cannot update it" });
      return;
    }

    const result = await transaction(async (client) => {
      const claim = await findTenantClaim(claimId, req.user!.hospitalId, { client, lock: true });
      if (!claim) return { status: 404, body: { message: "Claim not found" } };
      const document = claim.documents.find((item) => item._id === documentId && item.journeyStep === stepKey);
      if (!document) return { status: 404, body: { message: "The document is not attached to this step" } };

      delete document.journeyStep;
      await saveClaim(claim, client);
      // Saved details are cleared when they came from this file, or when no file is left to support them.
      const record = await findStepRecord(claim._id, stepKey, client);
      const recordCleared = record !== null &&
        (record.documentId === documentId || !claim.documents.some((item) => item.journeyStep === stepKey));
      if (recordCleared) await deleteStepRecord(claim._id, stepKey, client);
      await recordAuditEvent(req.user!, claim._id, "STEP_DOCUMENT_REMOVED", {
        journeyStep: stepKey,
        documentId,
        originalName: document.originalName,
        clearedStatus: recordCleared ? record.status : undefined,
      }, client);
      return { status: 200, body: { recordCleared } };
    });
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
}
