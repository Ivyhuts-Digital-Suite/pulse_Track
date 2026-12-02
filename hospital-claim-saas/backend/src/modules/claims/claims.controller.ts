import type { Request, Response, NextFunction } from "express";
import { unlink } from "fs/promises";
import path from "path";
import { Types } from "mongoose";
import { z } from "zod";
import { ClaimCase } from "../../models/ClaimCase.model";
import { Patient } from "../../models/Patient.model";
import { UserRole, WorkflowStage, WORKFLOW_STAGES } from "../../types/workflow.types";
import { claimUploadsDirectory } from "../../middleware/upload.middleware";
import { recordAuditEvent } from "../audit/audit.service";
import { getPatientClaimJourneys, type JourneyViewStatus } from "../../services/journey.service";

const nonEmptyString = z.string().trim().min(1);
const nonNegativeNumber = z.number().finite().nonnegative();
const patientIdentifier = nonEmptyString;
const newClaimSchema = z.object({
  patientRecordId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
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

function routeParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

async function removeUpload(fileName: string): Promise<void> {
  if (path.basename(fileName) !== fileName) {
    throw new Error("Stored document filename is invalid");
  }
  await unlink(path.join(claimUploadsDirectory, fileName));
}

export async function listClaims(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claims = await ClaimCase.find({ hospitalId: req.user!.hospitalId }).sort({ updatedAt: -1 });
    res.json(claims.map((claim) => {
      const effective = claim.stage === WorkflowStage.REGISTER ? WorkflowStage.ASSESS_VERIFY : claim.stage;
      if (claim.stage === WorkflowStage.REGISTER) {
        claim.set("stage", effective);
      }
      return claim;
    }));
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

    const { patient, encounter, policy, patientRecordId } = parsedBody.data;
    if (patientRecordId) {
      const patientRecord = await Patient.findOne({
        _id: patientRecordId,
        hospitalId: req.user!.hospitalId,
      }).select("_id uhid fullName dateOfBirth age gender address");
      if (!patientRecord) {
        res.status(404).json({ message: "Registered patient not found" });
        return;
      }
      if (patient.patientId !== patientRecord.uhid || patient.name !== patientRecord.fullName) {
        res.status(400).json({ message: "Claim patient details do not match the selected patient record" });
        return;
      }
    }
    const claim = await ClaimCase.create({
      hospitalId: req.user!.hospitalId,
      createdBy: req.user!.userId,
      ...(patientRecordId ? { patientRecordId: new Types.ObjectId(patientRecordId) } : {}),
      patient,
      encounter: {
        ...encounter,
        admissionDate: new Date(`${encounter.admissionDate}T00:00:00.000Z`),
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
          consentSigned: false,
          idProofType: "Aadhaar Card",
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
    const claimId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!Types.ObjectId.isValid(claimId)) {
      res.status(400).json({ message: "Invalid claim identifier" });
      return;
    }
    const claim = await ClaimCase.findOne({ _id: claimId, hospitalId: req.user!.hospitalId })
      .populate("documents.uploadedBy", "name role");
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    if (claim.stage === WorkflowStage.REGISTER) {
      claim.set("stage", WorkflowStage.ASSESS_VERIFY);
    }
    res.json(claim);
  } catch (error) {
    next(error);
  }
}

export async function advanceClaim(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!Types.ObjectId.isValid(claimId)) {
      res.status(400).json({ message: "Invalid claim identifier" });
      return;
    }
    const claim = await ClaimCase.findOne({ _id: claimId, hospitalId: req.user!.hospitalId });
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }

    const effectiveStage = claim.stage === WorkflowStage.REGISTER
      ? WorkflowStage.ASSESS_VERIFY
      : claim.stage as WorkflowStage;
    const currentIndex = WORKFLOW_STAGES.indexOf(effectiveStage);
    const activeStage = effectiveStage;
    const nextStage = WORKFLOW_STAGES[currentIndex + 1];
    const isFinalStage = currentIndex === WORKFLOW_STAGES.length - 1;
    const isClosing = isFinalStage && req.body?.stage === activeStage;
    if (
      currentIndex < 0 ||
      (isFinalStage ? !isClosing : req.body?.stage !== nextStage)
    ) {
      res.status(400).json({ message: "Claims can only advance to the next workflow stage" });
      return;
    }
    if (claim.isClosed) {
      res.status(409).json({ message: "This claim has already been settled and closed" });
      return;
    }

    const actor = req.user!;
    if (actor.role !== UserRole.ADMIN && !stageRoles[activeStage].includes(actor.role)) {
      res.status(403).json({
        message: `The ${activeStage} stage can only be completed by: ${stageRoles[activeStage].join(", ")}`,
        allowedRoles: stageRoles[activeStage],
      });
      return;
    }

    const parsedData = stageDataSchemas[activeStage].safeParse(req.body?.data);
    if (!parsedData.success) {
      res.status(400).json({
        message: "Stage data validation failed",
        errors: parsedData.error.flatten(),
      });
      return;
    }
    const note = req.body?.note;
    if (note !== undefined && (typeof note !== "string" || note.length > 2000)) {
      res.status(400).json({ message: "Stage note must be a string of 2000 characters or fewer" });
      return;
    }

    const previousStage = claim.stage;
    claim.set(`stageData.${stageDataPaths[activeStage]}`, parsedData.data);
    if (activeStage === WorkflowStage.REGISTER) {
      const registerData = parsedData.data as z.infer<typeof stageDataSchemas[WorkflowStage.REGISTER]>;
      claim.set("policy.insurer", registerData.insurerName);
      claim.set("policy.tpa", registerData.tpaName);
      claim.set("policy.policyNumber", registerData.policyNumber);
    } else if (activeStage === WorkflowStage.ASSESS_VERIFY) {
      const assessmentData = parsedData.data as z.infer<typeof stageDataSchemas[WorkflowStage.ASSESS_VERIFY]>;
      if (assessmentData.insurerName !== undefined) claim.set("policy.insurer", assessmentData.insurerName);
      if (assessmentData.tpaName !== undefined) claim.set("policy.tpa", assessmentData.tpaName);
      if (assessmentData.policyNumber !== undefined) claim.set("policy.policyNumber", assessmentData.policyNumber);
      if (assessmentData.estimatedAmount !== undefined) claim.set("encounter.estimatedAmount", assessmentData.estimatedAmount);
    } else if (activeStage === WorkflowStage.PRE_AUTHORIZE) {
      const preAuthorizationData = parsedData.data as z.infer<typeof stageDataSchemas[WorkflowStage.PRE_AUTHORIZE]>;
      claim.set("encounter.diagnosis", preAuthorizationData.diagnosis);
      claim.set("encounter.estimatedAmount", preAuthorizationData.estimatedCost);
    } else if (activeStage === WorkflowStage.TREAT_MONITOR) {
      const treatmentData = parsedData.data as z.infer<typeof stageDataSchemas[WorkflowStage.TREAT_MONITOR]>;
      claim.set("encounter.diagnosis", treatmentData.diagnosis);
      claim.set("encounter.estimatedAmount", treatmentData.estimatedCost);
    } else if (activeStage === WorkflowStage.DISCHARGE) {
      const dischargeData = parsedData.data as z.infer<typeof stageDataSchemas[WorkflowStage.DISCHARGE]>;
      claim.set("encounter.diagnosis", dischargeData.diagnosis);
    }
    if (isClosing) {
      claim.isClosed = true;
      claim.closedAt = new Date();
      const settlementAlreadyRecorded = claim.stageHistory.some(
        (entry: { stage: WorkflowStage }) => entry.stage === WorkflowStage.SETTLE_CLOSE,
      );
      if (!settlementAlreadyRecorded) {
        claim.stageHistory.push({
          stage: WorkflowStage.SETTLE_CLOSE,
          completedAt: claim.closedAt,
        });
      }
    } else {
      if (activeStage === WorkflowStage.ASSESS_VERIFY) {
        const registerAlreadyRecorded = claim.stageHistory.some(
          (entry: { stage: WorkflowStage }) => entry.stage === WorkflowStage.REGISTER,
        );
        if (!registerAlreadyRecorded && claim.stage === WorkflowStage.REGISTER) {
          claim.stageHistory.push({
            stage: WorkflowStage.REGISTER,
            completedAt: new Date(),
          });
        }
      }
      const alreadyRecorded = claim.stageHistory.some(
        (entry: { stage: WorkflowStage }) => entry.stage === activeStage,
      );
      if (!alreadyRecorded) {
        claim.stageHistory.push({
          stage: activeStage,
          completedAt: new Date(),
        });
      }
      claim.stage = nextStage;
    }
    claim.statusNote = typeof note === "string" ? note.trim() : undefined;
    await claim.save();
    await recordAuditEvent(req.user!, claim._id, isClosing ? "CLAIM_SETTLED_CLOSED" : "STAGE_CHANGED", {
      from: previousStage,
      to: claim.stage,
      note: claim.statusNote,
      isClosed: claim.isClosed,
    });
    res.json(claim);
  } catch (error) {
    next(error);
  }
}

export async function uploadClaimDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  let attachedToClaim = false;
  try {
    const claimId = routeParam(req.params.id);
    if (!Types.ObjectId.isValid(claimId)) {
      if (req.file) await unlink(req.file.path);
      res.status(400).json({ message: "Invalid claim identifier" });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: "A document file is required" });
      return;
    }

    const parsedType = documentTypeSchema.safeParse(req.body?.docType);
    if (!parsedType.success) {
      await unlink(req.file.path);
      res.status(400).json({ message: "A valid document type is required" });
      return;
    }

    const claim = await ClaimCase.findOne({ _id: claimId, hospitalId: req.user!.hospitalId });
    if (!claim) {
      await unlink(req.file.path);
      res.status(404).json({ message: "Claim not found" });
      return;
    }

    claim.documents.push({
      fileName: req.file.filename,
      originalName: path.basename(req.file.originalname).slice(0, 255),
      mimeType: req.file.mimetype,
      size: req.file.size,
      docType: parsedType.data,
      stage: claim.stage,
      uploadedBy: new Types.ObjectId(req.user!.userId),
      uploadedAt: new Date(),
    });
    const uploadedDocument = claim.documents[claim.documents.length - 1];
    await claim.save();
    attachedToClaim = true;
    await recordAuditEvent(req.user!, claim._id, "DOCUMENT_UPLOADED", {
      documentId: uploadedDocument._id.toString(),
      originalName: uploadedDocument.originalName,
      docType: uploadedDocument.docType,
      stage: uploadedDocument.stage,
    });
    res.status(201).json(uploadedDocument);
  } catch (error) {
    if (req.file && !attachedToClaim) {
      await unlink(req.file.path).catch((cleanupError: unknown) => {
        console.error("Failed to clean up an unrecorded upload", cleanupError);
      });
    }
    next(error);
  }
}

export async function deleteClaimDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    const documentId = routeParam(req.params.docId);
    if (!Types.ObjectId.isValid(claimId) || !Types.ObjectId.isValid(documentId)) {
      res.status(400).json({ message: "Invalid claim or document identifier" });
      return;
    }
    const claim = await ClaimCase.findOne({ _id: claimId, hospitalId: req.user!.hospitalId });
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    const document = claim.documents.id(documentId);
    if (!document) {
      res.status(404).json({ message: "Document not found" });
      return;
    }

    const details = {
      documentId: document._id.toString(),
      originalName: document.originalName,
      docType: document.docType,
      stage: document.stage,
    };
    await removeUpload(document.fileName);
    claim.documents.pull(document._id);
    await claim.save();
    await recordAuditEvent(req.user!, claim._id, "DOCUMENT_DELETED", details);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

export async function downloadClaimDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = routeParam(req.params.id);
    const documentId = routeParam(req.params.docId);
    if (!Types.ObjectId.isValid(claimId) || !Types.ObjectId.isValid(documentId)) {
      res.status(400).json({ message: "Invalid claim or document identifier" });
      return;
    }
    const claim = await ClaimCase.findOne({
      _id: claimId,
      hospitalId: req.user!.hospitalId,
    }).select("documents");
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    const document = claim.documents.id(documentId);
    if (!document) {
      res.status(404).json({ message: "Document not found" });
      return;
    }
    if (path.basename(document.fileName) !== document.fileName) {
      res.status(500).json({ message: "Stored document filename is invalid" });
      return;
    }

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", req.query.inline === "true" ? "inline" : "attachment");
    res.type(document.mimeType);
    res.sendFile(path.join(claimUploadsDirectory, document.fileName), (error) => {
      if (error) next(error);
    });
  } catch (error) {
    next(error);
  }
}

export async function stageCounts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const counts = await ClaimCase.aggregate([
      { $match: { hospitalId: new Types.ObjectId(req.user!.hospitalId) } },
      {
        $addFields: {
          effectiveStage: {
            $cond: [
              { $eq: ["$stage", WorkflowStage.REGISTER] },
              WorkflowStage.ASSESS_VERIFY,
              { $cond: [{ $eq: ["$stage", "CLOSED"] }, WorkflowStage.SETTLE_CLOSE, "$stage"] },
            ],
          },
        },
      },
      {
        $group: {
          _id: "$effectiveStage",
          count: { $sum: 1 },
          closedCount: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $eq: ["$isClosed", true] },
                    { $eq: ["$stage", WorkflowStage.SETTLE_CLOSE] },
                    { $eq: ["$stage", "CLOSED"] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);

    const linkedClaims = await ClaimCase.find({ hospitalId: req.user!.hospitalId })
      .select("patientRecordId patient.patientId")
      .lean();
    const linkedRecordIds = linkedClaims
      .map((claim) => claim.patientRecordId?.toString())
      .filter((id): id is string => Boolean(id));
    const linkedUhids = linkedClaims
      .map((claim) => claim.patient?.patientId)
      .filter((id): id is string => Boolean(id));
    const awaitingCount = await Patient.countDocuments({
      hospitalId: req.user!.hospitalId,
      _id: { $nin: linkedRecordIds },
      uhid: { $nin: linkedUhids },
    });
    const registerCount = counts.find((item) => item._id === WorkflowStage.REGISTER);
    if (registerCount) registerCount.count = 0;
    if (awaitingCount > 0) counts.push({ _id: WorkflowStage.REGISTER, count: awaitingCount, closedCount: 0 });
    res.json(counts);
  } catch (error) {
    next(error);
  }
}
