import type { UserRole } from "./index";

export type StageNumber = 1 | 2 | 3 | 4 | 5 | 6;
export const stageNumbers: StageNumber[] = [1, 2, 3, 4, 5, 6];

export const stageTitles: Record<StageNumber, string> = {
  1: "Patient Documentation",
  2: "All Docs from Hospital",
  3: "Reply from Insurance Company",
  4: "Claim",
  5: "Denial",
  6: "Collect",
};

export const stageShortTitles: Record<StageNumber, string> = {
  1: "Patient Documentation",
  2: "Hospital Docs",
  3: "Insurer Reply",
  4: "Claim",
  5: "Denial",
  6: "Collect",
};

export type StageTone = "done" | "current" | "attention" | "denied" | "pending" | "na";

export interface StageView {
  number: StageNumber;
  title: string;
  state: string;
  label: string;
  tone: StageTone;
}

export interface JourneySummary {
  journeyId: string;
  tag: string;
  claimId: string | null;
  claimNumber: string;
  patientRecordId: string | null;
  patientName: string;
  uhid: string;
  patientEmail: string | null;
  insurerTpa: string;
  policyNumber: string;
  diagnosis: string;
  ward: string;
  unreadChatCount: number;
  stages: StageView[];
  currentStage: StageNumber;
  closed: boolean;
  pendingDepartment: UserRole | null;
  task: string;
  statusLabel: string;
  isMyTurn: boolean;
  hasDraft: boolean;
  insurerState: InsurerState;
  claimedAmount: number | null;
  approvedAmount: number | null;
  settledAmount: number | null;
  patientBalance: number | null;
  patientCollected: number | null;
  outcome: "SETTLED_INSURANCE" | "COLLECTED_PATIENT" | null;
  utrReference: string | null;
  closedAt: string | null;
  updatedAt: string;
}

export type FileKind =
  | "GOV_ID" | "POLICY_CARD" | "PERSONAL_DOC"
  | "DIAGNOSIS_REPORT" | "CLINICAL_NOTES" | "ITEMIZED_BILL"
  | "INSURER_LETTER" | "PAYMENT_ADVICE" | "DENIAL_LETTER" | "RECEIPT" | "OTHER";

export const fileKindLabels: Record<FileKind, string> = {
  GOV_ID: "Government ID card",
  POLICY_CARD: "Health policy card",
  PERSONAL_DOC: "Personal document",
  DIAGNOSIS_REPORT: "Diagnosis report",
  CLINICAL_NOTES: "Clinical notes",
  ITEMIZED_BILL: "Itemized hospital bill",
  INSURER_LETTER: "Insurer letter",
  PAYMENT_ADVICE: "Payment advice",
  DENIAL_LETTER: "Denial letter",
  RECEIPT: "Receipt",
  OTHER: "Other",
};

export interface JourneyFile {
  _id: string;
  stage: StageNumber;
  kind: FileKind;
  originalName: string;
  mimeType: string;
  size: number;
  source: "OPERATOR" | "EMAIL";
  fields: Record<string, string>;
  rawText: string;
  verified: boolean;
  stored: boolean;
  hidden: boolean;
  storage: "DRIVE" | "DATABASE";
  /** Opens the file in Google Drive, for people who have access to that Drive. */
  driveLink: string | null;
  uploadedBy: string | null;
  uploadedAt: string;
}

export interface DriveStatus {
  configured: boolean;
  allowed: boolean;
  reason?: string;
  folderName: string;
  /** Documents still held in the database. */
  waiting: number;
  canConnect: boolean;
}

export interface DriveMoveResult {
  moved: number;
  failed: number;
  unreadable: number;
  waiting: number;
}

export interface JourneyEmail {
  _id: string;
  direction: "INBOUND" | "OUTBOUND";
  senderType: "PATIENT" | "HOSPITAL" | "INSURER" | "UNKNOWN";
  stage?: StageNumber;
  fromAddress: string;
  toAddress: string;
  subject: string;
  body: string;
  suggestion?: InsurerDecision;
  attachments: Array<{ name: string; mimeType: string; size: number; skipped?: string }>;
  sentAt: string;
}

export type InsurerState = "NOT_SUBMITTED" | "SUBMITTED" | "QUERY" | "REPLIED" | "APPROVED" | "PARTIAL" | "REJECTED";
export type InsurerDecision = "APPROVED" | "PARTIAL" | "QUERY" | "REJECTED";

export const decisionLabels: Record<InsurerDecision, string> = {
  APPROVED: "Approved",
  PARTIAL: "Partially approved",
  QUERY: "Query",
  REJECTED: "Rejected",
};

type SendMethod = "EMAIL" | "MANUAL" | "LEGACY";

export interface JourneyData {
  fields?: Record<string, Record<string, string>>;
  hospital?: { requestedAt?: string; requestedTo?: string; method?: SendMethod };
  draft?: { detectedAt: string; subject: string; diagnosis?: string; amount?: number };
  insurer?: {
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
    suggestion?: { decision: InsurerDecision; at: string; amount?: number; excerpt: string };
    history?: Array<{ at: string; event: string; note?: string }>;
  };
  payment?: { amount: number; utr: string; paidOn: string };
  denial?: { notifiedAt?: string; notifiedTo?: string; method?: SendMethod; payableAmount?: number };
  collection?: {
    outcome: "SETTLED_INSURANCE" | "COLLECTED_PATIENT";
    insuranceAmount?: number;
    patientAmount?: number;
    utr?: string;
    receiptNo?: string;
    notes?: string;
    at: string;
  };
}

export interface EmailContact {
  _id?: string;
  kind: "HOSPITAL" | "INSURER";
  name: string;
  email: string;
}

export interface GmailAccess {
  configured: boolean;
  allowed: boolean;
  reason?: string;
}

export interface GmailStatus extends GmailAccess {
  userEmail: string | null;
  lastSyncedAt: string | null;
  watchExpiresAt: string | null;
  pushConfigured: boolean;
  canConnect: boolean;
  /** 0 when automatic checks are off. */
  autoSyncSeconds: number;
  /** Whether patients are created from documents that new senders email in. */
  autoRegister: boolean;
}

export interface SyncResult {
  matched: number;
  unmatched: number;
  ignored: number;
  failed: number;
  remaining: number;
}

export interface JourneyDetail extends JourneySummary {
  data: JourneyData;
  files: JourneyFile[];
  emails: JourneyEmail[];
  hiddenEmails: number;
  editableStages: StageNumber[];
  canCreateClaim: boolean;
  gmail: GmailAccess;
  contacts: EmailContact[];
  suggestedRecipients: { hospital: string; insurer: string };
  claim: {
    encounter: { admissionDate: string; diagnosis?: string; estimatedAmount?: number; wardDepartment?: string };
    policy: { insurer?: string; tpa?: string; policyNumber?: string };
    createdAt: string;
  } | null;
}

/** Details carried from a journey into the form that creates its claim. */
export interface ClaimPrefill {
  diagnosis?: string;
  estimatedAmount?: string;
  insurer?: string;
  policyNumber?: string;
}
