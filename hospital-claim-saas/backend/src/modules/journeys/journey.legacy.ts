/** Carries claims and documents from the earlier workflow into the six-stage journey. */
import type { ClaimDocumentRecord, ClaimRecord } from "../../repositories/claim.repository";
import { WorkflowStage } from "../../types/workflow.types";
import { kindsByStage, stageFieldKeys, type FileKind, type JourneyData, type StageNumber } from "./journey.types";

const stepStages: Record<string, StageNumber> = {
  "tpa:eligibility": 1,
  "tpa:dischargeRequest": 2,
  "tpa:claimFile": 2,
  "insurer:finalApproval": 2,
  "tpa:preAuthRequest": 3,
  "tpa:preAuthQuery": 3,
  "tpa:enhancementRequest": 3,
  "insurer:requestReview": 3,
  "insurer:preAuthDecision": 3,
  "insurer:enhancementDecision": 3,
  "tpa:deficiencyReply": 4,
  "tpa:reconciliation": 4,
  "insurer:fileScrutiny": 4,
  "insurer:paymentClearance": 4,
  "insurer:payment": 4,
  "tpa:patientShare": 6,
};

const typePlacement: Record<string, [StageNumber, FileKind]> = {
  ID_PROOF: [1, "GOV_ID"],
  POLICY_CARD: [1, "POLICY_CARD"],
  CLINICAL_REPORT: [2, "DIAGNOSIS_REPORT"],
  DISCHARGE_SUMMARY: [2, "CLINICAL_NOTES"],
  FINAL_BILL: [2, "ITEMIZED_BILL"],
  PRE_AUTH_LETTER: [3, "INSURER_LETTER"],
};

export function legacyPlacement(document: Pick<ClaimDocumentRecord, "docType" | "journeyStep">): { stage: StageNumber; kind: FileKind } {
  const byStep = document.journeyStep ? stepStages[document.journeyStep] : undefined;
  const byType = typePlacement[document.docType];
  const stage = byStep ?? byType?.[0] ?? 2;
  const kind = byType && kindsByStage[stage].includes(byType[1]) ? byType[1] : "OTHER";
  return { stage, kind };
}

const iso = (value: Date | string | undefined): string | undefined =>
  value === undefined ? undefined : new Date(value).toISOString();

const numberOf = (value: unknown): number | undefined => typeof value === "number" ? value : undefined;

/** Only states the old record clearly proves are carried over. */
export function legacyData(claim: ClaimRecord, steps: Array<{ stepKey: string; fields: Record<string, string> }>): JourneyData {
  const fields: Record<string, Record<string, string>> = {};
  for (const step of steps) {
    const stage = stepStages[step.stepKey];
    if (!stage) continue;
    const kept = Object.entries(step.fields).filter(([key, value]) => value && stageFieldKeys[stage].includes(key));
    if (kept.length > 0) fields[stage] = { ...fields[stage], ...Object.fromEntries(kept) };
  }

  const closed = claim.isClosed || (claim.stage as string) === "CLOSED";
  const submitted = closed || claim.stage === WorkflowStage.SUBMIT_CLAIM || claim.stage === WorkflowStage.SETTLE_CLOSE;
  const data: JourneyData = Object.keys(fields).length > 0 ? { fields } : {};
  if (!submitted) return data;

  const { submitClaim, discharge, settleClose } = claim.stageData ?? {};
  const submittedAt = claim.stageHistory?.find((entry) => entry.stage === WorkflowStage.SUBMIT_CLAIM)?.completedAt ?? claim.updatedAt;
  data.insurer = {
    state: "SUBMITTED",
    method: "LEGACY",
    submittedAt: iso(submittedAt),
    claimedAmount: numberOf(submitClaim?.claimedAmount) ?? numberOf(discharge?.finalBillAmount) ?? claim.encounter.estimatedAmount,
    reference: submitClaim?.claimSubmissionRef,
  };

  const settled = numberOf(settleClose?.settledAmount);
  if (closed && settled !== undefined) {
    const at = iso(claim.closedAt ?? claim.updatedAt)!;
    const utr = settleClose?.settlementRef ?? "";
    data.insurer = { ...data.insurer, state: "APPROVED", approvedAmount: settled, decidedAt: at };
    data.payment = { amount: settled, utr, paidOn: at.slice(0, 10), recordedAt: at };
    data.collection = { outcome: "SETTLED_INSURANCE", insuranceAmount: settled, utr, at };
  }
  return data;
}
