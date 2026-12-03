import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { listContacts } from "../../repositories/email.repository";
import { findOpenPatientJourney, insertJourney } from "../../repositories/journey.repository";
import { insertPatient, listTenantPatients, patientUhidExists } from "../../repositories/patient.repository";
import { gmailAccess } from "../gmail/gmail.access";
import { runAction } from "../journeys/journey.actions";
import { suggestedContact } from "../journeys/journey.service";

function redactAadhaarDigits(value: string): string {
  return value
    .replace(/\b\d{4}(?:[\s-]\d{4}){2}\b/g, "")
    .replace(/\b\d{12}\b/g, "")
    .trim();
}

const patientSchema = z.object({
  uhid: z.string().regex(/^(?:[2-9]\d{11}|[2-9]\d{3}\s\d{4}\s\d{4})$/).optional(),
  fullName: z.string().transform(redactAadhaarDigits).pipe(z.string().min(1).max(120)),
  dateOfBirth: z.string().date().optional(),
  age: z.number().int().min(0).max(130).optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).optional(),
  address: z.string().transform(redactAadhaarDigits).pipe(z.string().max(500)).optional(),
  email: z.union([z.string().trim().toLowerCase().email().max(254), z.literal("")]).optional(),
  verificationMethod: z.enum(["OCR", "MANUAL"]).optional(),
}).strict();

type HospitalRequest = "SENT" | "SKIPPED" | "FAILED";

/** Asks the hospital for its documents as soon as a patient is registered. Never fails the registration. */
async function requestHospitalDocuments(user: AuthenticatedUser, patientId: string): Promise<HospitalRequest> {
  try {
    const journey = await insertJourney({ hospitalId: user.hospitalId, patientId })
      ?? await findOpenPatientJourney(patientId, user.hospitalId);
    const access = gmailAccess(user);
    if (!journey || !access.configured || !access.allowed) return "SKIPPED";
    const to = suggestedContact(await listContacts(user.hospitalId), "HOSPITAL", []);
    if (!to) return "SKIPPED";
    await runAction(user, journey._id, "requestHospital", { to, send: true });
    return "SENT";
  } catch (error) {
    console.error("The hospital document request could not be sent", error instanceof Error ? error.message : error);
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

export async function createPatient(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = patientSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Patient details are invalid", errors: parsed.error.flatten() });
      return;
    }
    const uhid = parsed.data.uhid?.replace(/\D/g, "");
    if (!uhid) {
      res.status(400).json({ message: "A valid 12-digit Aadhaar number is required as the Patient UHID." });
      return;
    }
    if (await patientUhidExists(req.user!.hospitalId, uhid)) {
      res.status(409).json({ message: "A patient with this Aadhaar UHID is already registered." });
      return;
    }
    const patient = await insertPatient({
      hospitalId: req.user!.hospitalId,
      uhid,
      fullName: parsed.data.fullName,
      dateOfBirth: parsed.data.dateOfBirth ? new Date(`${parsed.data.dateOfBirth}T00:00:00.000Z`) : undefined,
      age: parsed.data.age,
      gender: parsed.data.gender,
      address: parsed.data.address,
      email: parsed.data.email || undefined,
      verificationMethod: parsed.data.verificationMethod ?? "MANUAL",
    });
    res.status(201).json({ ...patient, hospitalRequest: await requestHospitalDocuments(req.user!, patient._id) });
  } catch (error) {
    next(error);
  }
}
