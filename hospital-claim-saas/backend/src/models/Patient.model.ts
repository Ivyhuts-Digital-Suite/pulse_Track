import { model, Schema, Types, type InferSchemaType } from "mongoose";

const patientSchema = new Schema(
  {
    hospitalId: { type: Types.ObjectId, ref: "Hospital", required: true, index: true },
    uhid: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    dateOfBirth: { type: Date },
    age: { type: Number, min: 0, max: 130 },
    gender: { type: String, enum: ["MALE", "FEMALE", "OTHER"] },
    address: { type: String, trim: true },
    idVerificationReference: { type: String, default: "[Aadhaar Redacted]", immutable: true },
    verificationMethod: { type: String, enum: ["OCR", "MANUAL"], default: "MANUAL" },
  },
  { timestamps: true },
);

patientSchema.index({ hospitalId: 1, uhid: 1 }, { unique: true });

export type PatientDocument = InferSchemaType<typeof patientSchema>;
export const Patient = model("Patient", patientSchema);
