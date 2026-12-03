import path from "path";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { transaction } from "../../config/db";
import { findTenantClaim, saveClaim } from "../../repositories/claim.repository";
import {
  findFile,
  findJourney,
  findJourneyByClaim,
  insertFile,
  markFileRemoved,
  saveJourneyData,
  touchJourney,
  updateFile,
  type JourneyRecord,
} from "../../repositories/journey.repository";
import { isId } from "../../repositories/shared";
import { recordAuditEvent } from "../audit/audit.service";
import { driveAccess } from "../drive/drive.access";
import { discardFromDrive, storeInDrive } from "../drive/drive.storage";
import { gmailAccess } from "../gmail/gmail.access";
import { fetchPatientMail } from "../gmail/gmail.sync";
import { MailSendError } from "../gmail/gmail.send";
import { ActionError, isActionName, runAction } from "./journey.actions";
import { journeyFileContent } from "./journey.files";
import { ensureJourneys, journeyDetail, listSummaries, loadParties, patientEmailOf } from "./journey.service";
import { canEditStage } from "./journey.state";
import { fileKinds, kindsByStage, stageFieldKeys, type StageNumber } from "./journey.types";

const stageSchema = z.coerce.number().int().min(1).max(6).transform((value) => value as StageNumber);
const readOnlyMessage = "Your role can view this stage but cannot update it";

function fail(res: Response, next: NextFunction, error: unknown): void {
  if (error instanceof ActionError || error instanceof MailSendError) res.status(error.status).json({ message: error.message });
  else next(error);
}

async function journeyFor(req: Request, res: Response): Promise<JourneyRecord | null> {
  const id = String(req.params.id);
  const journey = isId(id) ? await findJourney(id, req.user!.hospitalId) : null;
  if (!journey) res.status(404).json({ message: "Journey not found" });
  return journey;
}

const respondWithDetail = async (req: Request, res: Response, id: string, status = 200): Promise<void> => {
  const journey = await findJourney(id, req.user!.hospitalId);
  res.status(status).json(await journeyDetail(journey!, req.user!));
};

export async function list(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const status = req.query.status ?? "active";
    if (status !== "active" && status !== "completed" && status !== "all") {
      res.status(400).json({ message: "status must be active, completed or all" });
      return;
    }
    const journeys = await listSummaries(req.user!);
    res.json({
      journeys: status === "all" ? journeys : journeys.filter((journey) => journey.closed === (status === "completed")),
    });
  } catch (error) {
    next(error);
  }
}

export async function detail(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const journey = await journeyFor(req, res);
    if (journey) res.json(await journeyDetail(journey, req.user!));
  } catch (error) {
    next(error);
  }
}

export async function byClaim(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claimId = String(req.params.claimId);
    if (!isId(claimId) || !await findTenantClaim(claimId, req.user!.hospitalId)) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    await ensureJourneys(req.user!.hospitalId);
    const journey = await findJourneyByClaim(claimId, req.user!.hospitalId);
    if (!journey) {
      res.status(404).json({ message: "Journey not found" });
      return;
    }
    res.json(await journeyDetail(journey, req.user!));
  } catch (error) {
    next(error);
  }
}

export async function action(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const name = String(req.params.action);
    const journey = await journeyFor(req, res);
    if (!journey) return;
    if (!isActionName(name)) {
      res.status(404).json({ message: "Unknown action" });
      return;
    }
    await runAction(req.user!, journey._id, name, req.body);
    await respondWithDetail(req, res, journey._id);
  } catch (error) {
    fail(res, next, error);
  }
}

export async function fetchPersonalMail(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const journey = await journeyFor(req, res);
    if (!journey) return;
    if (!canEditStage(req.user!.role, 1)) {
      res.status(403).json({ message: readOnlyMessage });
      return;
    }
    const access = gmailAccess(req.user!);
    if (!access.allowed || !access.configured) {
      res.status(access.allowed ? 409 : 403).json({ message: access.reason });
      return;
    }
    const { patient } = await loadParties(journey);
    const address = patientEmailOf(journey, patient);
    if (!address || !/^[^\s{}()"]+@[^\s{}()"]+$/.test(address)) {
      res.status(409).json({ message: "Save the patient's email address first." });
      return;
    }
    const result = await fetchPatientMail(journey.hospitalId, journey._id, address);
    await recordAuditEvent(req.user!, journey.claimId ?? journey._id, "PATIENT_MAIL_FETCHED", { matched: result.matched });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

const fieldsSchema = z.object({ fields: z.record(z.string().trim().max(1000)) }).strict();

export async function saveStageFields(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const stage = stageSchema.safeParse(req.params.stage);
    const parsed = fieldsSchema.safeParse(req.body);
    const journey = await journeyFor(req, res);
    if (!journey) return;
    if (!stage.success || !parsed.success || Object.keys(parsed.data.fields).some((key) => !stageFieldKeys[stage.data].includes(key))) {
      res.status(400).json({ message: "Stage details are invalid" });
      return;
    }
    if (!canEditStage(req.user!.role, stage.data)) {
      res.status(403).json({ message: readOnlyMessage });
      return;
    }
    const fields = Object.fromEntries(Object.entries(parsed.data.fields).filter(([, value]) => value !== ""));

    await transaction(async (client) => {
      const current = (await findJourney(journey._id, journey.hospitalId, { client, lock: true }))!;
      const data = structuredClone(current.data);
      data.fields = { ...data.fields, [stage.data]: fields };
      await saveJourneyData(current._id, data, client);

      // Saving is the operator's confirmation, so the claim picks up the verified policy and diagnosis.
      if (current.claimId && (stage.data === 1 || stage.data === 2)) {
        const claim = await findTenantClaim(current.claimId, current.hospitalId, { client, lock: true });
        if (claim && !claim.isClosed) {
          if (stage.data === 1 && fields.policyNumber) claim.policy.policyNumber = fields.policyNumber;
          if (stage.data === 1 && fields.insurerName && !claim.policy.insurer) claim.policy.insurer = fields.insurerName;
          if (stage.data === 2 && fields.diagnosis) claim.encounter.diagnosis = fields.diagnosis;
          await saveClaim(claim, client);
        }
      }
      await recordAuditEvent(req.user!, current.claimId ?? current._id, "STAGE_DETAILS_SAVED", { stage: stage.data }, client);
    });
    await respondWithDetail(req, res, journey._id);
  } catch (error) {
    next(error);
  }
}

const uploadSchema = z.object({
  stage: stageSchema,
  kind: z.enum(fileKinds),
  replaces: z.string().regex(/^[a-f\d]{24}$/i).optional(),
});

export async function uploadFile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const journey = await journeyFor(req, res);
    if (!journey) return;
    const file = req.file;
    const parsed = uploadSchema.safeParse(req.body);
    if (!file || !parsed.success || !kindsByStage[parsed.data.stage].includes(parsed.data.kind)) {
      res.status(400).json({ message: "Choose a file and a document type for this stage" });
      return;
    }
    const { stage, kind, replaces } = parsed.data;
    if (!canEditStage(req.user!.role, stage)) {
      res.status(403).json({ message: "Your role can view this stage but cannot upload to it" });
      return;
    }
    const originalName = path.basename(file.originalname).slice(0, 255);
    const drive = driveAccess(req.user!);
    // Uploaded before the transaction, so that no record is locked while the file travels.
    const copy = drive.configured && drive.allowed
      ? await storeInDrive({ folder: journey.tag, name: originalName, mimeType: file.mimetype, content: file.buffer })
      : undefined;
    const saved = await transaction(async (client) => {
      if (replaces && await findFile(replaces, journey._id, client)) await markFileRemoved(replaces, client);
      const record = await insertFile({
        journeyId: journey._id,
        stage,
        kind,
        originalName,
        mimeType: file.mimetype,
        size: file.size,
        content: copy ? null : file.buffer,
        driveFileId: copy?.id,
        driveLink: copy?.link,
        source: "OPERATOR",
        uploadedBy: req.user!.userId,
      }, client);
      await touchJourney(journey._id, client);
      await recordAuditEvent(req.user!, journey.claimId ?? journey._id, replaces ? "DOCUMENT_REPLACED" : "DOCUMENT_UPLOADED", {
        stage, docType: kind, originalName: record!.originalName,
      }, client);
      return record!;
    }).catch(async (error: unknown) => {
      if (copy) await discardFromDrive([copy.id]);
      throw error;
    });
    res.status(201).json(saved);
  } catch (error) {
    next(error);
  }
}

async function fileFor(req: Request, res: Response) {
  const journey = await journeyFor(req, res);
  if (!journey) return null;
  const fileId = String(req.params.fileId);
  const file = isId(fileId) ? await findFile(fileId, journey._id) : null;
  if (!file) {
    res.status(404).json({ message: "Document not found" });
    return null;
  }
  if (file.source === "EMAIL" && !gmailAccess(req.user!).allowed) {
    res.status(403).json({ message: "Your account cannot open documents received by email" });
    return null;
  }
  if (file.driveFileId && !driveAccess(req.user!).allowed) {
    res.status(403).json({ message: "Your account cannot open documents stored in Google Drive" });
    return null;
  }
  return { journey, file };
}

export async function downloadFile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const found = await fileFor(req, res);
    if (!found) return;
    const { claim } = await loadParties(found.journey);
    const content = await journeyFileContent(found.journey, claim, found.file);
    if (!content) {
      res.status(404).json({ message: "No copy of this file is stored. Open it in Gmail or upload it again." });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `${req.query.inline === "true" ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(found.file.originalName)}`);
    res.type(found.file.mimeType).send(content);
  } catch (error) {
    next(error);
  }
}

const fileChangeSchema = z.object({
  verified: z.boolean().optional(),
  kind: z.enum(fileKinds).optional(),
  fields: z.record(z.string().max(1000)).optional(),
  rawText: z.string().max(30000).optional(),
}).strict();

export async function changeFile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const found = await fileFor(req, res);
    if (!found) return;
    const { journey, file } = found;
    const parsed = fileChangeSchema.safeParse(req.body);
    if (!parsed.success || (parsed.data.kind && !kindsByStage[file.stage].includes(parsed.data.kind))) {
      res.status(400).json({ message: "The document change is invalid" });
      return;
    }
    if (!canEditStage(req.user!.role, file.stage)) {
      res.status(403).json({ message: readOnlyMessage });
      return;
    }
    if (parsed.data.verified && !file.stored) {
      res.status(409).json({ message: "A document without a stored copy cannot be verified. Upload it first." });
      return;
    }
    const kind = parsed.data.kind ?? file.kind;
    await transaction(async (client) => {
      await updateFile(file._id, {
        kind,
        // A document relabelled as something else has to be checked again.
        verified: parsed.data.verified ?? (kind === file.kind && file.verified),
        fields: parsed.data.fields ?? file.fields,
        rawText: parsed.data.rawText ?? file.rawText,
      }, client);
      await touchJourney(journey._id, client);
      if (parsed.data.verified !== undefined) {
        await recordAuditEvent(req.user!, journey.claimId ?? journey._id, parsed.data.verified ? "DOCUMENT_VERIFIED" : "DOCUMENT_UNVERIFIED", {
          stage: file.stage, docType: kind, originalName: file.originalName,
        }, client);
      }
    });
    await respondWithDetail(req, res, journey._id);
  } catch (error) {
    next(error);
  }
}

/** Takes a document off the journey. The stored copy is kept. */
export async function removeFile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const found = await fileFor(req, res);
    if (!found) return;
    const { journey, file } = found;
    if (!canEditStage(req.user!.role, file.stage)) {
      res.status(403).json({ message: readOnlyMessage });
      return;
    }
    await transaction(async (client) => {
      await markFileRemoved(file._id, client);
      await touchJourney(journey._id, client);
      await recordAuditEvent(req.user!, journey.claimId ?? journey._id, "DOCUMENT_REMOVED", {
        stage: file.stage, docType: file.kind, originalName: file.originalName,
      }, client);
    });
    await respondWithDetail(req, res, journey._id);
  } catch (error) {
    next(error);
  }
}
