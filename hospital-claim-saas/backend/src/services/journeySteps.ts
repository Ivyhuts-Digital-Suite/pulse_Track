import { UserRole } from "../types/workflow.types";

export type StepGroup = "eligibility" | "preauth" | "billing" | "settlement";

/** Journey map steps and the set of details captured for each. */
export const stepGroups = {
  "tpa:eligibility": "eligibility",
  "tpa:preAuthRequest": "preauth",
  "tpa:preAuthQuery": "preauth",
  "tpa:enhancementRequest": "preauth",
  "tpa:dischargeRequest": "billing",
  "tpa:patientShare": "billing",
  "tpa:claimFile": "billing",
  "tpa:deficiencyReply": "settlement",
  "tpa:reconciliation": "settlement",
  "insurer:requestReview": "preauth",
  "insurer:preAuthDecision": "preauth",
  "insurer:enhancementDecision": "preauth",
  "insurer:finalApproval": "billing",
  "insurer:fileScrutiny": "settlement",
  "insurer:paymentClearance": "settlement",
  "insurer:payment": "settlement",
} as const satisfies Record<string, StepGroup>;

export type StepKey = keyof typeof stepGroups;
export const stepKeys = Object.keys(stepGroups) as [StepKey, ...StepKey[]];

export function isStepKey(value: unknown): value is StepKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(stepGroups, value);
}

export const groupFields: Record<StepGroup, readonly string[]> = {
  eligibility: ["patientName", "policyNumber", "insurerName", "memberId", "sumInsured"],
  preauth: ["preAuthRef", "amount", "decisionStatus", "queryRemarks", "approvalDate"],
  billing: ["billNumber", "finalBillAmount", "patientShare", "dischargeDate", "diagnosis"],
  settlement: ["utr", "settledAmount", "deductions", "settlementDate", "notes"],
};

const groupRoles: Record<StepGroup, readonly UserRole[]> = {
  eligibility: [UserRole.FRONT_DESK, UserRole.TPA_DESK],
  preauth: [UserRole.CLINICAL, UserRole.TPA_DESK],
  billing: [UserRole.FRONT_DESK, UserRole.CLINICAL, UserRole.TPA_DESK],
  settlement: [UserRole.TPA_DESK],
};

export function canEditStep(role: UserRole, step: StepKey): boolean {
  return role === UserRole.ADMIN || groupRoles[stepGroups[step]].includes(role);
}

export type StepRecordStatus = "DONE" | "HOLD" | "DENIED" | "WAITING";

export function statusForFields(fields: Record<string, string>): StepRecordStatus {
  switch (fields.decisionStatus) {
    case "Denied": return "DENIED";
    case "Query Raised": return "HOLD";
    case "Pending": return "WAITING";
    default: return "DONE";
  }
}
