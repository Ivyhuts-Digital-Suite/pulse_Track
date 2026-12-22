export type StageNumber = 1 | 2 | 3 | 4 | 5 | 6;

export const stageTitles: Record<StageNumber, string> = {
  1: "Patient Documentation",
  2: "All Docs from Hospital",
  3: "Reply from Insurance Company",
  4: "Claim",
  5: "Denial",
  6: "Collect",
};

export const fileKinds = [
  "GOV_ID", "POLICY_CARD", "PERSONAL_DOC",
  "DIAGNOSIS_REPORT", "CLINICAL_NOTES", "ITEMIZED_BILL",
  "INSURER_LETTER", "PAYMENT_ADVICE", "DENIAL_LETTER", "RECEIPT", "OTHER",
] as const;
export type FileKind = (typeof fileKinds)[number];

export const kindsByStage: Record<StageNumber, readonly FileKind[]> = {
  1: ["GOV_ID", "POLICY_CARD", "PERSONAL_DOC", "OTHER"],
  2: ["DIAGNOSIS_REPORT", "CLINICAL_NOTES", "ITEMIZED_BILL", "OTHER"],
  3: ["INSURER_LETTER", "OTHER"],
  4: ["PAYMENT_ADVICE", "OTHER"],
  5: ["DENIAL_LETTER", "OTHER"],
  6: ["RECEIPT", "OTHER"],
};

export const kindLabels: Partial<Record<FileKind, string>> = {
  GOV_ID: "Government ID card",
  POLICY_CARD: "Health policy card",
  DIAGNOSIS_REPORT: "Diagnosis report",
  CLINICAL_NOTES: "Clinical notes",
  ITEMIZED_BILL: "Itemized hospital bill",
};

/** What a stage cannot be saved, and so verified, without. */
export const requiredFieldKeys: Record<StageNumber, readonly string[]> = {
  1: ["patientName", "policyNumber", "insurerName"],
  2: ["finalBillAmount", "diagnosis"],
  3: [],
  4: [],
  5: [],
  6: [],
};

export const fieldLabels: Record<string, string> = {
  patientName: "Patient Name",
  policyNumber: "Policy Number",
  insurerName: "Insurer / TPA Name",
  finalBillAmount: "Final Bill Amount",
  diagnosis: "Diagnosis / Procedure",
};

export const requiredPatientKinds: readonly FileKind[] = ["GOV_ID", "POLICY_CARD"];
export const requiredHospitalKinds: readonly FileKind[] = ["DIAGNOSIS_REPORT", "CLINICAL_NOTES", "ITEMIZED_BILL"];

export const stageFieldKeys: Record<StageNumber, readonly string[]> = {
  1: ["patientName", "policyNumber", "insurerName", "memberId", "sumInsured"],
  2: ["billNumber", "finalBillAmount", "patientShare", "dischargeDate", "diagnosis"],
  3: ["preAuthRef", "amount", "decisionStatus", "queryRemarks", "approvalDate"],
  4: ["utr", "settledAmount", "deductions", "settlementDate", "notes"],
  5: ["preAuthRef", "amount", "queryRemarks", "approvalDate"],
  6: ["utr", "settledAmount", "settlementDate", "notes"],
};

export type InsurerState = "NOT_SUBMITTED" | "SUBMITTED" | "QUERY" | "REPLIED" | "APPROVED" | "PARTIAL" | "REJECTED";
export type InsurerDecision = "APPROVED" | "PARTIAL" | "QUERY" | "REJECTED";
export type SendMethod = "EMAIL" | "MANUAL" | "LEGACY";

export interface InsurerProgress {
  state: InsurerState;
  submittedAt?: string;
  submittedTo?: string;
  method?: SendMethod;
  claimedAmount?: number;
  approvedAmount?: number;
  reference?: string;
  reason?: string;
  queryNote?: string;
  decidedAt?: string;
  repliedAt?: string;
  /** Read from an insurer email. It never changes the state until an operator confirms it. */
  suggestion?: { decision: InsurerDecision; messageId: string; at: string; amount?: number; excerpt: string };
  history?: Array<{ at: string; event: string; note?: string }>;
}

export type NoticeKind = "approval" | "settlement" | "rejection";

/** What became of an email that goes to the patient by itself. */
export interface PatientNotice {
  status: "SENT" | "FAILED";
  at: string;
  to?: string;
  message?: string;
}

/** Who stopped a journey during review, and why. */
export interface ReviewDecision {
  reason: string;
  at: string;
  by: string;
  /** The stage the journey was on, which decides who may lift a hold. */
  stage?: StageNumber;
}

export interface JourneyData {
  /** Paused during review. It can be resumed. */
  hold?: ReviewDecision;
  /** Closed during review. It cannot be reopened. */
  rejection?: ReviewDecision;
  patientEmail?: string;
  /** Per stage, the details filled in from documents that nobody has confirmed yet. */
  autoFields?: Record<string, string[]>;
  /** Per stage, the details an operator typed, changed or cleared. Documents never replace these. */
  manualFields?: Record<string, string[]>;
  notices?: Partial<Record<NoticeKind, PatientNotice>>;
  /** Structured details saved for each stage, keyed by stage number. */
  fields?: Record<string, Record<string, string>>;
  /** The waiting email this patient was registered from. Its documents belong on stage 1 of this journey. */
  sourceEmailId?: string;
  hospital?: {
    requestedAt?: string;
    requestedTo?: string;
    method?: SendMethod;
    /** Asked for at registration, and sent by itself once stage 1 is verified. */
    queuedTo?: string;
  };
  /** The last email asking the patient for the stage 1 documents still missing. */
  patientRequest?: { requestedAt: string; requestedTo: string };
  /** Details read from hospital mail before a claim exists. An operator confirms them by creating the claim. */
  draft?: { detectedAt: string; messageId: string; subject: string; diagnosis?: string; amount?: number };
  insurer?: InsurerProgress;
  payment?: { amount: number; utr: string; paidOn: string; recordedAt: string };
  /** The last time the insurer was asked to pay, and how often. */
  paymentRequest?: { requestedAt: string; requestedTo: string; count: number };
  denial?: { notifiedAt?: string; notifiedTo?: string; method?: SendMethod; payableAmount?: number };
  collection?: {
    outcome: "SETTLED_INSURANCE" | "COLLECTED_PATIENT";
    insuranceAmount?: number;
    patientAmount?: number;
    utr?: string;
    receiptNo?: string;
    notes?: string;
    at: string;
    /** Stage 4 and 6 documents attached to the settlement email to the patient. */
    noticeFileIds?: string[];
  };
}
