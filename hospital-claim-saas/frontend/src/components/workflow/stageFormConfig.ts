import type { StageDataKey, UserRole, WorkflowStage } from "../../types";

export interface StageField {
  key: StageDataKey;
  label: string;
  kind: "text" | "textarea" | "number" | "date" | "checkbox" | "select";
  required?: boolean;
  requiredWhen?: { key: StageDataKey; value: string | boolean };
  options?: { label: string; value: string | boolean }[];
  min?: number;
  step?: number;
}

export interface StageFormConfig {
  dataKey:
    | "register"
    | "assessVerify"
    | "preAuthorize"
    | "treatMonitor"
    | "discharge"
    | "submitClaim"
    | "settleClose";
  label: string;
  allowedRoles: UserRole[];
  fields: StageField[];
}

const yesNoOptions = [
  { label: "Select yes or no", value: "" },
  { label: "Yes", value: true },
  { label: "No", value: false },
];

export const stageFormConfig: Record<WorkflowStage, StageFormConfig> = {
  "01_REGISTER": {
    dataKey: "register",
    label: "Register",
    allowedRoles: ["FRONT_DESK", "CLINICAL", "TPA_DESK"],
    fields: [
      { key: "consentSigned", label: "Patient consent has been signed", kind: "checkbox", required: true },
      {
        key: "idProofType",
        label: "ID proof type",
        kind: "select",
        required: true,
        options: [
          { label: "Select ID proof type", value: "" },
          { label: "Aadhaar Card", value: "Aadhaar Card" },
          { label: "PAN Card", value: "PAN Card" },
          { label: "Passport", value: "Passport" },
          { label: "Voter ID", value: "Voter ID" },
          { label: "Driving Licence", value: "Driving Licence" },
        ],
      },
      { key: "insurerName", label: "Insurer name", kind: "text", required: true },
      { key: "tpaName", label: "TPA name", kind: "text", required: true },
      { key: "policyNumber", label: "Policy number", kind: "text", required: true },
    ],
  },
  "02_ASSESS_VERIFY": {
    dataKey: "assessVerify",
    label: "Assess & verify",
    allowedRoles: ["CLINICAL", "TPA_DESK"],
    fields: [
      { key: "diagnosis", label: "Diagnosis", kind: "textarea", required: true },
      {
        key: "idProofType",
        label: "ID proof type",
        kind: "select",
        options: [
          { label: "Select ID proof type", value: "" },
          { label: "Aadhaar Card", value: "Aadhaar Card" },
          { label: "PAN Card", value: "PAN Card" },
          { label: "Passport", value: "Passport" },
          { label: "Voter ID", value: "Voter ID" },
          { label: "Driving Licence", value: "Driving Licence" },
        ],
      },
      { key: "insurerName", label: "Insurer name", kind: "text" },
      { key: "tpaName", label: "TPA name", kind: "text" },
      { key: "policyNumber", label: "Policy number", kind: "text" },
      { key: "estimatedAmount", label: "Estimated claim amount", kind: "number", required: true, min: 0, step: 0.01 },
      { key: "treatmentPlan", label: "Treatment plan", kind: "textarea", required: true },
      { key: "eligibilityVerified", label: "Eligibility verified", kind: "select", required: true, options: yesNoOptions },
      { key: "networkHospital", label: "Network hospital", kind: "select", required: true, options: yesNoOptions },
      { key: "coverageLimit", label: "Coverage limit", kind: "number", required: true, min: 0, step: 0.01 },
    ],
  },
  "03_PRE_AUTHORIZE": {
    dataKey: "preAuthorize",
    label: "Pre-authorize",
    allowedRoles: ["CLINICAL", "TPA_DESK"],
    fields: [
      { key: "diagnosis", label: "Confirmed diagnosis", kind: "text", required: true },
      { key: "clinicalJustification", label: "Clinical justification", kind: "textarea", required: true },
      { key: "estimatedCost", label: "Estimated cost", kind: "number", required: true, min: 0, step: 0.01 },
      {
        key: "preAuthStatus",
        label: "Pre-authorization status",
        kind: "select",
        required: true,
        options: [
          { label: "Select status", value: "" },
          { label: "Pending", value: "PENDING" },
          { label: "Approved", value: "APPROVED" },
          { label: "Denied", value: "DENIED" },
        ],
      },
      { key: "approvedAmount", label: "Approved amount", kind: "number", min: 0, step: 0.01, requiredWhen: { key: "preAuthStatus", value: "APPROVED" } },
      { key: "preAuthRefNumber", label: "Pre-authorization reference", kind: "text", requiredWhen: { key: "preAuthStatus", value: "APPROVED" } },
    ],
  },
  "04_TREAT_MONITOR": {
    dataKey: "treatMonitor",
    label: "Treat & monitor",
    allowedRoles: ["CLINICAL", "TPA_DESK"],
    fields: [
      { key: "diagnosis", label: "Clinical diagnosis", kind: "text", required: true },
      { key: "clinicalNotes", label: "Clinical notes", kind: "textarea", required: true },
      { key: "estimatedCost", label: "Current estimated cost", kind: "number", required: true, min: 0, step: 0.01 },
      { key: "enhancementRequested", label: "Request cost enhancement", kind: "select", required: true, options: yesNoOptions },
      { key: "enhancementAmount", label: "Enhancement amount", kind: "number", min: 0, step: 0.01, requiredWhen: { key: "enhancementRequested", value: true } },
    ],
  },
  "05_DISCHARGE": {
    dataKey: "discharge",
    label: "Discharge",
    allowedRoles: ["CLINICAL", "TPA_DESK", "FRONT_DESK"],
    fields: [
      { key: "diagnosis", label: "Confirmed diagnosis", kind: "text", required: true },
      { key: "dischargeSummary", label: "Discharge summary", kind: "textarea", required: true },
      { key: "finalBillAmount", label: "Final bill amount", kind: "number", required: true, min: 0, step: 0.01 },
      { key: "finalCashlessApproved", label: "Final cashless approved", kind: "number", required: true, min: 0, step: 0.01 },
      { key: "patientPayableShare", label: "Patient payable share", kind: "number", required: true, min: 0, step: 0.01 },
    ],
  },
  "06_SUBMIT_CLAIM": {
    dataKey: "submitClaim",
    label: "Submit claim",
    allowedRoles: ["TPA_DESK"],
    fields: [
      { key: "claimedAmount", label: "Claimed amount", kind: "number", required: true, min: 0, step: 0.01 },
      { key: "claimSubmissionRef", label: "Claim submission reference", kind: "text", required: true },
      { key: "additionalEvidenceNotes", label: "Additional evidence notes", kind: "textarea" },
      { key: "insurerQueryNote", label: "Insurer query / appeal note", kind: "textarea" },
    ],
  },
  "07_SETTLE_CLOSE": {
    dataKey: "settleClose",
    label: "Settle & close",
    allowedRoles: ["TPA_DESK"],
    fields: [
      { key: "settledAmount", label: "Settled amount", kind: "number", required: true, min: 0, step: 0.01 },
      { key: "deductions", label: "Deductions", kind: "number", required: true, min: 0, step: 0.01 },
      { key: "settlementRef", label: "Settlement reference", kind: "text", required: true },
      { key: "followUpDate", label: "Follow-up date", kind: "date" },
    ],
  },
};

export function getStageData(claim: { stageData?: import("../../types").ClaimStageData }, stage: WorkflowStage) {
  return claim.stageData?.[stageFormConfig[stage].dataKey];
}
