import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { listContacts } from "../../repositories/email.repository";
import { transaction } from "../../config/db";
import { findJourney, findOpenPatientJourney, insertJourney, saveJourneyData } from "../../repositories/journey.repository";
import { findPatientByUhid, insertPatient, listTenantPatients, patientUhidExists } from "../../repositories/patient.repository";
import { episodeSummary } from "../journeys/journey.episodes";
import { gmailAccess } from "../gmail/gmail.access";
import { suggestedContact } from "../journeys/journey.service";

function redactAadhaarDigits(value: string): string {
  return value
    .replace(/\b\d{4}(?:[\s-]\d{4}){2}\b/g, "")
    .replace(/\b\d{12}\b/g, "")
    .trim();
}

export const patientSchema = z.object({
  uhid: z.string().regex(/^(?:[2-9]\d{11}|[2-9]\d{3}\s\d{4}\s\d{4})$/).optional(),
  fullName: z.string().transform(redactAadhaarDigits).pipe(z.string().min(1).max(120)),
  dateOfBirth: z.string().date().optional(),
  age: z.number().int().min(0).max(130).optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).optional(),
  address: z.string().transform(redactAadhaarDigits).pipe(z.string().max(500)).optional(),
  email: z.union([z.string().trim().toLowerCase().email().max(254), z.literal("")]).optional(),
  verificationMethod: z.enum(["OCR", "MANUAL"]).optional(),
}).strict();

/** QUEUED: the request goes by itself once stage 1 is verified, since stage 2 waits for stage 1. */
type HospitalRequest = "QUEUED" | "SKIPPED" | "FAILED";

/** Whether to ask the hospital for its documents on registering, as confirmed by the operator. */
export const hospitalChoice = {
  requestHospital: z.boolean().optional(),
  hospitalEmail: z.string().trim().toLowerCase().email().max(254).optional(),
};

/** Arranges for the hospital to be asked for its documents. Never fails the registration. */
async function requestHospitalDocuments(user: AuthenticatedUser, patientId: string, chosen?: string): Promise<HospitalRequest> {
  try {
    const journey = await insertJourney({ hospitalId: user.hospitalId, patientId })
      ?? await findOpenPatientJourney(patientId, user.hospitalId);
    const access = gmailAccess(user);
    if (!journey || !access.configured || !access.allowed) return "SKIPPED";
    const to = chosen || suggestedContact(await listContacts(user.hospitalId), "HOSPITAL", []);
    if (!to) return "SKIPPED";
    await transaction(async (client) => {
      const current = await findJourney(journey._id, user.hospitalId, { client, lock: true });
      if (!current || current.data.hospital?.requestedAt) return;
      await saveJourneyData(current._id, { ...current.data, hospital: { ...current.data.hospital, queuedTo: to } }, client);
    });
    return "QUEUED";
  } catch (error) {
    console.error("The hospital document request could not be arranged", error instanceof Error ? error.message : error);
    return "FAILED";
  }
}

export async function listPatients(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json(await listTenantPatients(req.user!.hospitalId));
  } catch (error) {
    next(error);
  }
}

type NewPatient = z.infer<typeof patientSchema> & { uhid: string };

/** Creates the patient and their journey. Returns null when the ID number is already registered. */
export async function registerPatient(user: AuthenticatedUser, data: NewPatient, options: { requestHospital: boolean; hospitalEmail?: string }) {
  if (await patientUhidExists(user.hospitalId, data.uhid)) return null;
  let patient;
  try {
    patient = await insertPatient({
      hospitalId: user.hospitalId,
      uhid: data.uhid,
      fullName: data.fullName as string,
      dateOfBirth: data.dateOfBirth ? new Date(`${data.dateOfBirth}T00:00:00.000Z`) : undefined,
      age: data.age,
      gender: data.gender,
      address: data.address,
      email: data.email || undefined,
      verificationMethod: data.verificationMethod ?? "MANUAL",
    });
  } catch (error) {
    // Registered by someone else a moment ago.
    if ((error as { code?: string }).code === "23505") return null;
    throw error;
  }
  const hospitalRequest: HospitalRequest = options.requestHospital ? await requestHospitalDocuments(user, patient._id, options.hospitalEmail) : "SKIPPED";
  const journey = await insertJourney({ hospitalId: user.hospitalId, patientId: patient._id })
    ?? await findOpenPatientJourney(patient._id, user.hospitalId);
  return { patient, journey, hospitalRequest };
}

/** Looks a patient up by their 12-digit ID number before anyone registers them again. */
export async function matchPatient(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const uhid = String(req.query.uhid ?? "").replace(/\D/g, "");
    if (uhid.length !== 12) {
      res.status(400).json({ message: "Give a 12-digit ID number" });
      return;
    }
    const patient = await findPatientByUhid(req.user!.hospitalId, uhid);
    if (!patient) {
      res.json({ found: false });
      return;
    }
    res.json({ found: true, ...await episodeSummary(req.user!.hospitalId, patient) });
  } catch (error) {
    next(error);
  }
}

export async function createPatient(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = patientSchema.extend(hospitalChoice).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Patient details are invalid", errors: parsed.error.flatten() });
      return;
    }
    const uhid = parsed.data.uhid?.replace(/\D/g, "");
    if (!uhid) {
      res.status(400).json({ message: "A valid 12-digit Aadhaar number is required as the Patient UHID." });
      return;
    }
    const { requestHospital, hospitalEmail, ...details } = parsed.data;
    const created = await registerPatient(req.user!, { ...details, uhid }, { requestHospital: requestHospital === true, hospitalEmail });
    if (!created) {
      res.status(409).json({ message: "A patient with this Aadhaar UHID is already registered." });
      return;
    }
    res.status(201).json({ ...created.patient, hospitalRequest: created.hospitalRequest });
  } catch (error) {
    next(error);
  }
}
