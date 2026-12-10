import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { transaction } from "../../config/db";
import { findTenantClaim, insertClaim, listTenantClaims, type ClaimRecord } from "../../repositories/claim.repository";
import { findTenantPatient, listTenantPatients } from "../../repositories/patient.repository";
import { isId, userSummaries } from "../../repositories/shared";
import { WorkflowStage } from "../../types/workflow.types";
import { recordAuditEvent } from "../audit/audit.service";
import { claimDocumentContent } from "../journeys/journey.files";
import { findOpenPatientJourney, listFiles } from "../../repositories/journey.repository";
import { attachClaimJourney } from "../journeys/journey.service";
import { hospitalStage, patientStage } from "../journeys/journey.state";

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

function toIsoDate(date: string): string {
  return new Date(`${date}T00:00:00.000Z`).toISOString();
}

/** Claims still marked as registration are presented at the assessment stage. */
function withEffectiveStage<T extends Pick<ClaimRecord, "stage">>(claim: T): T {
  return claim.stage === WorkflowStage.REGISTER ? { ...claim, stage: WorkflowStage.ASSESS_VERIFY } : claim;
}

function routeParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

export async function listClaims(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claims = await listTenantClaims(req.user!.hospitalId);
    res.json(claims.map(withEffectiveStage));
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
    let journeyPatientId = patientRecordId;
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
    // A claim typed in for an already registered patient still joins that patient's journey.
    journeyPatientId ??= (await listTenantPatients(req.user!.hospitalId)).find((item) => item.uhid === patient.patientId)?._id;
    // A registered patient's claim is confirmed only once their documents and the hospital's have been verified.
    if (journeyPatientId) {
      const waiting = await findOpenPatientJourney(journeyPatientId, req.user!.hospitalId);
      if (!waiting) {
        res.status(409).json({ message: "This patient has no journey waiting for a claim. Attach their documents on Overview to start one." });
        return;
      }
      if (waiting.data.hold) {
        res.status(409).json({ message: "This journey is on hold. Resume it on Overview first." });
        return;
      }
      const snapshot = { hasClaim: false, claimClosed: false, data: waiting.data, files: await listFiles([waiting._id]) };
      if (patientStage(snapshot) !== "VERIFIED" || hospitalStage(snapshot) !== "COMPLETE") {
        res.status(409).json({ message: "Save stage 1 (patient documents) and stage 2 (hospital documents) first. A claim is confirmed once both are verified." });
        return;
      }
    }
    const claim = await transaction(async (client) => {
      const created = await insertClaim({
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
      }, client);
      await attachClaimJourney(created, journeyPatientId, client);
      return created;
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

export async function downloadClaimDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    const documentId = routeParam(req.params.docId);
    if (!isId(claimId) || !isId(documentId)) {
      res.status(400).json({ message: "Invalid claim or document identifier" });
      return;
    }
    const claim = await findTenantClaim(claimId, req.user!.hospitalId);
    const document = claim?.documents.find((item) => item._id === documentId);
    if (!claim || !document) {
      res.status(404).json({ message: "Document not found" });
      return;
    }
    const content = await claimDocumentContent(claim._id, document);
    if (!content) {
      res.status(404).json({ message: "The stored file is no longer available" });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", req.query.inline === "true" ? "inline" : "attachment");
    res.type(document.mimeType).send(content);
  } catch (error) {
    next(error);
  }
}
