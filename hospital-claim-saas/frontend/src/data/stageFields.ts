import type { ClaimDocument } from "../types";

export type StepGroup = "eligibility" | "preauth" | "billing" | "settlement";

export type FieldKind = "text" | "name" | "reference" | "amount" | "date" | "textarea" | "decision" | "id";

export interface DetailField {
  key: string;
  label: string;
  kind: FieldKind;
}

export const decisionOptions = ["Approved", "Query Raised", "Denied", "Pending"];

export const groupFields: Record<StepGroup, DetailField[]> = {
  eligibility: [
    { key: "patientName", label: "Patient Name", kind: "name" },
    { key: "policyNumber", label: "Policy Number", kind: "reference" },
    { key: "insurerName", label: "Insurer / TPA Name", kind: "text" },
    { key: "memberId", label: "Member ID / UHID", kind: "id" },
    { key: "sumInsured", label: "Sum Insured", kind: "amount" },
  ],
  preauth: [
    { key: "preAuthRef", label: "Pre-Auth Reference No.", kind: "reference" },
    { key: "amount", label: "Requested / Approved Amount", kind: "amount" },
    { key: "decisionStatus", label: "Decision Status", kind: "decision" },
    { key: "queryRemarks", label: "Query / Remarks", kind: "textarea" },
    { key: "approvalDate", label: "Approval Date", kind: "date" },
  ],
  billing: [
    { key: "billNumber", label: "Hospital Bill No.", kind: "reference" },
    { key: "finalBillAmount", label: "Final Bill Amount", kind: "amount" },
    { key: "patientShare", label: "Patient Payable Share", kind: "amount" },
    { key: "dischargeDate", label: "Discharge Date", kind: "date" },
    { key: "diagnosis", label: "Diagnosis / Procedure", kind: "textarea" },
  ],
  settlement: [
    { key: "utr", label: "UTR / Transaction Reference", kind: "reference" },
    { key: "settledAmount", label: "Settled Amount", kind: "amount" },
    { key: "deductions", label: "Deductions / TDS", kind: "amount" },
    { key: "settlementDate", label: "Settlement Date", kind: "date" },
    { key: "notes", label: "Deficiency / Clearance Notes", kind: "textarea" },
  ],
};

/** Detail set and default document type for each journey map step. */
export const stepSettings: Record<string, { group: StepGroup; docType: ClaimDocument["docType"] }> = {
  "tpa:eligibility": { group: "eligibility", docType: "POLICY_CARD" },
  "tpa:preAuthRequest": { group: "preauth", docType: "CLINICAL_REPORT" },
  "tpa:preAuthQuery": { group: "preauth", docType: "OTHER" },
  "tpa:enhancementRequest": { group: "preauth", docType: "CLINICAL_REPORT" },
  "tpa:dischargeRequest": { group: "billing", docType: "DISCHARGE_SUMMARY" },
  "tpa:patientShare": { group: "billing", docType: "OTHER" },
  "tpa:claimFile": { group: "billing", docType: "FINAL_BILL" },
  "tpa:deficiencyReply": { group: "settlement", docType: "OTHER" },
  "tpa:reconciliation": { group: "settlement", docType: "OTHER" },
  "insurer:requestReview": { group: "preauth", docType: "OTHER" },
  "insurer:preAuthDecision": { group: "preauth", docType: "PRE_AUTH_LETTER" },
  "insurer:enhancementDecision": { group: "preauth", docType: "PRE_AUTH_LETTER" },
  "insurer:finalApproval": { group: "billing", docType: "OTHER" },
  "insurer:fileScrutiny": { group: "settlement", docType: "OTHER" },
  "insurer:paymentClearance": { group: "settlement", docType: "OTHER" },
  "insurer:payment": { group: "settlement", docType: "OTHER" },
};
