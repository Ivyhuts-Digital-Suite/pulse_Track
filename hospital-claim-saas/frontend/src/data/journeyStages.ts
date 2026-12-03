import type { FileKind, StageNumber } from "../types/journey";
import { groupFields, type DetailField, type StepGroup } from "./stageFields";

interface StageSettings {
  group: StepGroup;
  fieldKeys: string[];
  kinds: FileKind[];
  /** Documents the stage cannot complete without. */
  required: FileKind[];
}

export const stageSettings: Record<StageNumber, StageSettings> = {
  1: { group: "eligibility", fieldKeys: ["patientName", "policyNumber", "insurerName", "memberId", "sumInsured"], kinds: ["GOV_ID", "POLICY_CARD", "PERSONAL_DOC", "OTHER"], required: ["GOV_ID", "POLICY_CARD"] },
  2: { group: "billing", fieldKeys: ["billNumber", "finalBillAmount", "patientShare", "dischargeDate", "diagnosis"], kinds: ["DIAGNOSIS_REPORT", "CLINICAL_NOTES", "ITEMIZED_BILL", "OTHER"], required: ["DIAGNOSIS_REPORT", "CLINICAL_NOTES", "ITEMIZED_BILL"] },
  3: { group: "preauth", fieldKeys: ["preAuthRef", "amount", "decisionStatus", "queryRemarks", "approvalDate"], kinds: ["INSURER_LETTER", "OTHER"], required: [] },
  4: { group: "settlement", fieldKeys: ["utr", "settledAmount", "deductions", "settlementDate", "notes"], kinds: ["PAYMENT_ADVICE", "OTHER"], required: [] },
  5: { group: "preauth", fieldKeys: ["preAuthRef", "amount", "queryRemarks", "approvalDate"], kinds: ["DENIAL_LETTER", "OTHER"], required: [] },
  6: { group: "settlement", fieldKeys: ["utr", "settledAmount", "settlementDate", "notes"], kinds: ["RECEIPT", "OTHER"], required: [] },
};

export function stageFields(stage: StageNumber): DetailField[] {
  const { group, fieldKeys } = stageSettings[stage];
  return groupFields[group].filter((field) => fieldKeys.includes(field.key));
}
