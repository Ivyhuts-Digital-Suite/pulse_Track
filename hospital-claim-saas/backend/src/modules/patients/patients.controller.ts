import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { Patient } from "../../models/Patient.model";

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
  verificationMethod: z.enum(["OCR", "MANUAL"]).optional(),
}).strict();

export async function listPatients(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const patients = await Patient.find({ hospitalId: req.user!.hospitalId }).sort({ updatedAt: -1 });
    res.json(patients);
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
    const exists = await Patient.exists({ hospitalId: req.user!.hospitalId, uhid });
    if (exists) {
      res.status(409).json({ message: "A patient with this Aadhaar UHID is already registered." });
      return;
    }
    const patient = await Patient.create({
      hospitalId: req.user!.hospitalId,
      uhid,
      fullName: parsed.data.fullName,
      dateOfBirth: parsed.data.dateOfBirth ? new Date(`${parsed.data.dateOfBirth}T00:00:00.000Z`) : undefined,
      age: parsed.data.age,
      gender: parsed.data.gender,
      address: parsed.data.address,
      idVerificationReference: "[Aadhaar Redacted]",
      verificationMethod: parsed.data.verificationMethod ?? "MANUAL",
    });
    res.status(201).json(patient);
  } catch (error) {
    next(error);
  }
}
