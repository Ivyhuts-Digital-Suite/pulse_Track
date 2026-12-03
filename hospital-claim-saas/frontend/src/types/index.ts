export type UserRole = "ADMIN" | "FRONT_DESK" | "CLINICAL" | "TPA_DESK";

export type WorkflowStage =
  | "01_REGISTER"
  | "02_ASSESS_VERIFY"
  | "03_PRE_AUTHORIZE"
  | "04_TREAT_MONITOR"
  | "05_DISCHARGE"
  | "06_SUBMIT_CLAIM"
  | "07_SETTLE_CLOSE";

export interface SessionUser {
  id: string;
  hospitalId: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface ClaimCase {
  _id: string;
  patientRecordId?: string;
  patient: { name: string; patientId?: string; phone?: string; dateOfBirth?: string; address?: string; age?: number; gender?: string };
  encounter: { admissionDate: string; diagnosis?: string; estimatedAmount?: number; wardDepartment?: string };
  policy: { insurer?: string; tpa?: string; policyNumber?: string; memberId?: string };
  stage: WorkflowStage;
  stageHistory?: Array<{ stage: WorkflowStage; completedAt: string }>;
  stageData?: ClaimStageData;
  isClosed: boolean;
  closedAt?: string;
  documents: ClaimDocument[];
  statusNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClaimStageData {
  register?: {
    consentSigned?: boolean;
    idProofType?: string;
    insurerName?: string;
    tpaName?: string;
    policyNumber?: string;
  };
  assessVerify?: {
    diagnosis?: string;
    idProofType?: string;
    insurerName?: string;
    tpaName?: string;
    policyNumber?: string;
    estimatedAmount?: number;
    treatmentPlan?: string;
    eligibilityVerified?: boolean;
    networkHospital?: boolean;
    coverageLimit?: number;
  };
  preAuthorize?: {
    diagnosis?: string;
    clinicalJustification?: string;
    estimatedCost?: number;
    preAuthStatus?: "PENDING" | "APPROVED" | "DENIED";
    approvedAmount?: number;
    preAuthRefNumber?: string;
  };
  treatMonitor?: {
    diagnosis?: string;
    clinicalNotes?: string;
    estimatedCost?: number;
    enhancementRequested?: boolean;
    enhancementAmount?: number;
  };
  discharge?: {
    diagnosis?: string;
    dischargeSummary?: string;
    finalBillAmount?: number;
    finalCashlessApproved?: number;
    patientPayableShare?: number;
  };
  submitClaim?: {
    claimedAmount?: number;
    claimSubmissionRef?: string;
    additionalEvidenceNotes?: string;
    insurerQueryNote?: string;
  };
  settleClose?: {
    settledAmount?: number;
    deductions?: number;
    settlementRef?: string;
    followUpDate?: string;
  };
}

export type StageDataKey =
  | keyof NonNullable<ClaimStageData["register"]>
  | keyof NonNullable<ClaimStageData["assessVerify"]>
  | keyof NonNullable<ClaimStageData["preAuthorize"]>
  | keyof NonNullable<ClaimStageData["treatMonitor"]>
  | keyof NonNullable<ClaimStageData["discharge"]>
  | keyof NonNullable<ClaimStageData["submitClaim"]>
  | keyof NonNullable<ClaimStageData["settleClose"]>;

export interface ChatMessage {
  _id: string;
  caseId: string;
  senderId: string | { _id: string; name: string; role: UserRole };
  body: string;
  readReceipts: Array<string | { _id: string; name: string; role: UserRole }>;
  createdAt: string;
}

export interface ClaimDocument {
  _id: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  docType: "ID_PROOF" | "POLICY_CARD" | "CLINICAL_REPORT" | "PRE_AUTH_LETTER" | "DISCHARGE_SUMMARY" | "FINAL_BILL" | "OTHER";
  journeyStep?: string;
  source?: "OPERATOR" | "EMAIL";
  stage: WorkflowStage;
  uploadedBy: string | { _id: string; name: string; role: UserRole };
  uploadedAt: string;
}

export interface AuditEvent {
  _id: string;
  actorId: string | { _id: string; name: string; role: UserRole };
  action: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

export interface PatientJourneyStep {
  key: string;
  label: string;
  status: "completed" | "current" | "upcoming";
  meta: string;
  group: "SETTLEMENT" | null;
}

export interface StepDocument {
  _id: string;
  originalName: string;
  journeyStep: string;
}

export type StepRecordStatus = "DONE" | "HOLD" | "DENIED" | "WAITING";

export interface StepDetail {
  canEdit: boolean;
  documents: ClaimDocument[];
  record: {
    documentId: string | null;
    fields: Record<string, string>;
    rawText: string;
    status: StepRecordStatus;
    savedAt: string;
  } | null;
}

export interface PatientClaimJourney {
  claimId: string;
  claimNumber: string;
  stage: WorkflowStage;
  isAwaitingClaim?: boolean;
  holdState?: "NOT_ELIGIBLE" | "DENIED" | "AWAITING_INSURER" | null;
  enhancementRequested?: boolean | null;
  stepDocuments?: StepDocument[];
  stepRecords?: Array<{ stepKey: string; status: StepRecordStatus }>;
  patientShare?: number | null;
  actionLabel?: string;
  patientProfile?: {
    patientId: string;
    fullName: string;
    uhid: string;
    dateOfBirth?: string;
    age?: number;
    gender?: string;
    address?: string;
  };
  patientName: string;
  uhid: string;
  insurerTpa: string;
  tpaName?: string;
  diagnosis: string;
  ward?: string;
  unreadChatCount: number;
  isMyTurn: boolean;
  statusLabel: string;
  pendingDepartment: UserRole | null;
  actionUrl: string;
  steps: PatientJourneyStep[];
  claimedAmount: number | null;
  settledAmount: number | null;
  utrReference: string | null;
  closedAt: string | null;
}

export const workflowStages: WorkflowStage[] = [
  "01_REGISTER",
  "02_ASSESS_VERIFY",
  "03_PRE_AUTHORIZE",
  "04_TREAT_MONITOR",
  "05_DISCHARGE",
  "06_SUBMIT_CLAIM",
  "07_SETTLE_CLOSE",
];

export const workflowLabels: Record<WorkflowStage, string> = {
  "01_REGISTER": "Register",
  "02_ASSESS_VERIFY": "Assess & verify",
  "03_PRE_AUTHORIZE": "Pre-authorize",
  "04_TREAT_MONITOR": "Treat & monitor",
  "05_DISCHARGE": "Discharge",
  "06_SUBMIT_CLAIM": "Submit claim",
  "07_SETTLE_CLOSE": "Settle & close",
};
