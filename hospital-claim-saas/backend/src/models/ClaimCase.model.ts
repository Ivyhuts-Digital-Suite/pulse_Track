import { model, Schema, Types, type InferSchemaType } from "mongoose";
import { WorkflowStage, WORKFLOW_STAGES } from "../types/workflow.types";

const registrationDataSchema = new Schema(
  {
    consentSigned: { type: Boolean, required: true, default: false },
    idProofType: { type: String, trim: true, default: "" },
    insurerName: { type: String, trim: true, default: "" },
    tpaName: { type: String, trim: true, default: "" },
    policyNumber: { type: String, trim: true, default: "" },
  },
  { _id: false },
);

const assessmentDataSchema = new Schema(
  {
    diagnosis: { type: String, required: true, trim: true },
    idProofType: { type: String, trim: true },
    insurerName: { type: String, trim: true },
    tpaName: { type: String, trim: true },
    policyNumber: { type: String, trim: true },
    estimatedAmount: { type: Number, min: 0 },
    treatmentPlan: { type: String, required: true, trim: true },
    eligibilityVerified: { type: Boolean, required: true },
    networkHospital: { type: Boolean, required: true },
    coverageLimit: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const preAuthorizeDataSchema = new Schema(
  {
    diagnosis: { type: String, trim: true },
    clinicalJustification: { type: String, required: true, trim: true },
    estimatedCost: { type: Number, required: true, min: 0 },
    preAuthStatus: { type: String, enum: ["PENDING", "APPROVED", "DENIED"], required: true },
    approvedAmount: { type: Number, min: 0 },
    preAuthRefNumber: { type: String, trim: true },
  },
  { _id: false },
);

const treatmentDataSchema = new Schema(
  {
    diagnosis: { type: String, trim: true },
    clinicalNotes: { type: String, required: true, trim: true },
    estimatedCost: { type: Number, min: 0 },
    enhancementRequested: { type: Boolean, required: true },
    enhancementAmount: { type: Number, min: 0 },
  },
  { _id: false },
);

const dischargeDataSchema = new Schema(
  {
    diagnosis: { type: String, trim: true },
    dischargeSummary: { type: String, required: true, trim: true },
    finalBillAmount: { type: Number, required: true, min: 0 },
    finalCashlessApproved: { type: Number, required: true, min: 0 },
    patientPayableShare: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const claimSubmissionDataSchema = new Schema(
  {
    claimedAmount: { type: Number, min: 0 },
    claimSubmissionRef: { type: String, required: true, trim: true },
    additionalEvidenceNotes: { type: String, trim: true },
    insurerQueryNote: { type: String, trim: true },
  },
  { _id: false },
);

const settlementDataSchema = new Schema(
  {
    settledAmount: { type: Number, required: true, min: 0 },
    deductions: { type: Number, required: true, min: 0 },
    settlementRef: { type: String, required: true, trim: true },
    followUpDate: { type: Date },
  },
  { _id: false },
);

const claimDocumentSchema = new Schema(
  {
    fileName: { type: String, required: true },
    originalName: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 1 },
    docType: {
      type: String,
      enum: ["ID_PROOF", "POLICY_CARD", "CLINICAL_REPORT", "PRE_AUTH_LETTER", "DISCHARGE_SUMMARY", "FINAL_BILL", "OTHER"],
      required: true,
    },
    stage: { type: String, enum: WORKFLOW_STAGES, required: true },
    uploadedBy: { type: Types.ObjectId, ref: "User", required: true },
    uploadedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: true },
);

const claimCaseSchema = new Schema(
  {
    hospitalId: { type: Types.ObjectId, ref: "Hospital", required: true, index: true },
    createdBy: { type: Types.ObjectId, ref: "User", required: true },
    patientRecordId: { type: Types.ObjectId, ref: "Patient", index: true },
    patient: {
      name: { type: String, required: true, trim: true },
      patientId: { type: String, trim: true },
      dateOfBirth: { type: Date },
      address: { type: String, trim: true },
      phone: { type: String, trim: true },
      age: { type: Number, min: 0, max: 130 },
      gender: { type: String, enum: ["FEMALE", "MALE", "OTHER", "PREFER_NOT_TO_SAY"] },
    },
    encounter: {
      admissionDate: { type: Date, required: true },
      diagnosis: { type: String, trim: true },
      estimatedAmount: { type: Number, min: 0 },
      wardDepartment: { type: String, trim: true },
    },
    policy: {
      insurer: { type: String, trim: true },
      tpa: { type: String, trim: true },
      policyNumber: { type: String, trim: true },
      memberId: { type: String, trim: true },
    },
    stage: {
      type: String,
      enum: WORKFLOW_STAGES,
      default: WorkflowStage.REGISTER,
      required: true,
    },
    stageHistory: {
      type: [
        new Schema(
          {
            stage: { type: String, enum: WORKFLOW_STAGES, required: true },
            completedAt: { type: Date, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    stageData: {
      register: { type: registrationDataSchema },
      assessVerify: { type: assessmentDataSchema },
      preAuthorize: { type: preAuthorizeDataSchema },
      treatMonitor: { type: treatmentDataSchema },
      discharge: { type: dischargeDataSchema },
      submitClaim: { type: claimSubmissionDataSchema },
      settleClose: { type: settlementDataSchema },
    },
    isClosed: { type: Boolean, default: false, required: true },
    closedAt: { type: Date },
    documents: { type: [claimDocumentSchema], default: [] },
    statusNote: { type: String, trim: true },
  },
  { timestamps: true },
);

claimCaseSchema.index({ hospitalId: 1, createdAt: -1 });

export type ClaimCaseDocument = InferSchemaType<typeof claimCaseSchema>;
export const ClaimCase = model("ClaimCase", claimCaseSchema);
