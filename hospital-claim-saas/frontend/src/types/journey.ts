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
  /** Stage 2 waits for stage 1 to be verified. */
  locked?: boolean;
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
  /** Set while the journey is only waiting on the hospital or the insurer. */
  waitingOn: "HOSPITAL" | "INSURER" | null;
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
  outcome: "SETTLED_INSURANCE" | "COLLECTED_PATIENT" | "REJECTED_AT_REVIEW" | null;
  /** Paused during review. It can be resumed. */
  onHold: boolean;
  holdReason: string | null;
  rejectionReason: string | null;
  /** Stages 1 and 2 are verified. */
  reviewComplete: boolean;
  /** The claim exists and its documents are verified, so it belongs on the Claims page. */
  claimConfirmed: boolean;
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
  /** The patient's government ID card, however it is labelled. */
  idCard?: boolean;
  /** The email the document came in, when it came by email. */
  emailMessageId?: string;
}

export type NoticeKind = "approval" | "settlement" | "rejection";

/** What became of an email that goes to the patient by itself. */
export interface PatientNotice {
  status: "SENT" | "FAILED";
  at: string;
  to?: string;
  message?: string;
}

export interface DriveStatus {
  configured: boolean;
  allowed: boolean;
  reason?: string;
  folderName: string;
  /** The connected Google account, when known. */
  email?: string;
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
  /** On waiting messages: someone is registering or filing it right now. */
  registering?: boolean;
  /** On waiting messages: why it was not filed by itself. */
  holdReason?: string;
  /** Filed only because the sender had one active patient; its documents are checked once read. */
  provisional?: boolean;
  /** On waiting messages: the registered patients who use the sender's address. */
  senderPatients?: PatientMatch[];
  /** On waiting messages: the patient registered from this email, whose documents are not filed yet. */
  registeredAs?: { patientId: string; fullName: string; journeyId: string };
}

/** A registered patient that a waiting email may belong to. */
export interface PatientMatch {
  patientId: string;
  fullName: string;
  activeJourneyId: string | null;
  activeHasClaim: boolean;
  canStartNew: boolean;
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
  hold?: { reason: string; at: string; by: string; stage?: StageNumber };
  rejection?: { reason: string; at: string; by: string };
  /** Per stage, details filled from documents that nobody has confirmed yet. */
  autoFields?: Record<string, string[]>;
  /** Per stage, details an operator typed, changed or cleared. Documents never replace these. */
  manualFields?: Record<string, string[]>;
  notices?: Partial<Record<NoticeKind, PatientNotice>>;
  fields?: Record<string, Record<string, string>>;
  hospital?: { requestedAt?: string; requestedTo?: string; method?: SendMethod; queuedTo?: string };
  patientRequest?: { requestedAt: string; requestedTo: string };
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
    noticeFileIds?: string[];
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
  /** The kind of government ID found among the patient's documents. */
  idProofType?: string;
  diagnosis?: string;
  estimatedAmount?: string;
  insurer?: string;
  policyNumber?: string;
}
