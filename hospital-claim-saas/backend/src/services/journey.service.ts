import { Types } from "mongoose";
import { ChatMessage } from "../models/ChatMessage.model";
import { ClaimCase } from "../models/ClaimCase.model";
import { Patient } from "../models/Patient.model";
import type { AuthenticatedUser } from "../middleware/auth.middleware";
import { UserRole, WorkflowStage, WORKFLOW_STAGES } from "../types/workflow.types";

type JourneyStatus = "completed" | "current" | "upcoming";
export type JourneyViewStatus = "active" | "completed";

interface JourneyStep {
  key: string;
  label: string;
  status: JourneyStatus;
  meta: string;
  group: "SETTLEMENT" | null;
}

interface JourneyClaimSource {
  _id: Types.ObjectId;
  patient: {
    name: string;
    patientId?: string;
  };
  encounter: {
    admissionDate: Date;
    diagnosis?: string;
    estimatedAmount?: number;
    wardDepartment?: string;
  };
  policy: {
    insurer?: string;
    tpa?: string;
    policyNumber?: string;
  };
  stage: WorkflowStage;
  stageData?: {
    assessVerify?: { diagnosis?: string; treatmentPlan?: string };
    preAuthorize?: { diagnosis?: string; preAuthStatus?: string; preAuthRefNumber?: string };
    treatMonitor?: { diagnosis?: string; clinicalNotes?: string };
    discharge?: { diagnosis?: string; dischargeSummary?: string; finalBillAmount?: number };
    submitClaim?: { claimedAmount?: number; claimSubmissionRef?: string; insurerQueryNote?: string };
    settleClose?: { settledAmount?: number; settlementRef?: string };
  };
  isClosed?: boolean;
  closedAt?: Date;
  stageHistory?: Array<{ stage: WorkflowStage; completedAt: Date }>;
  documents?: Array<{ docType: string }>;
  createdAt: Date;
  updatedAt: Date;
}

interface RegisteredPatientJourneySource {
  _id: Types.ObjectId;
  uhid: string;
  fullName: string;
  dateOfBirth?: Date;
  age?: number;
  gender?: string;
  address?: string;
  createdAt: Date;
}

const actionTabs: Record<WorkflowStage, string> = {
  [WorkflowStage.REGISTER]: "registration",
  [WorkflowStage.ASSESS_VERIFY]: "clinical",
  [WorkflowStage.PRE_AUTHORIZE]: "preauth",
  [WorkflowStage.TREAT_MONITOR]: "treatment",
  [WorkflowStage.DISCHARGE]: "discharge",
  [WorkflowStage.SUBMIT_CLAIM]: "submission",
  [WorkflowStage.SETTLE_CLOSE]: "settlement",
};

interface PendingOwnership {
  ownerRole: UserRole | null;
  task: string;
}

function isCompletedClaim(claim: JourneyClaimSource): boolean {
  return claim.isClosed === true ||
    claim.stage === WorkflowStage.SETTLE_CLOSE ||
    (claim.stage as string) === "CLOSED";
}

function resolvePendingOwnership(claim: JourneyClaimSource): PendingOwnership {
  if (isCompletedClaim(claim)) {
    return { ownerRole: null, task: "Claim closed" };
  }

  switch (claim.stage) {
    case WorkflowStage.REGISTER:
      return { ownerRole: UserRole.TPA_DESK, task: "KYC & policy verification" };
    case WorkflowStage.ASSESS_VERIFY:
      return { ownerRole: UserRole.TPA_DESK, task: "KYC & policy verification" };
    case WorkflowStage.PRE_AUTHORIZE: {
      const assessment = claim.stageData?.assessVerify;
      const hasClinicalEstimate = Boolean(
        assessment?.diagnosis?.trim() &&
        assessment.treatmentPlan?.trim() &&
        typeof claim.encounter.estimatedAmount === "number",
      );
      return hasClinicalEstimate
        ? { ownerRole: UserRole.TPA_DESK, task: "Pre-authorization approval" }
        : { ownerRole: UserRole.CLINICAL, task: "Clinical assessment & estimate" };
    }
    case WorkflowStage.TREAT_MONITOR:
      return { ownerRole: UserRole.CLINICAL, task: "Treatment & monitoring notes" };
    case WorkflowStage.DISCHARGE: {
      const discharge = claim.stageData?.discharge;
      if (!discharge?.dischargeSummary?.trim()) {
        return { ownerRole: UserRole.CLINICAL, task: "Discharge summary" };
      }
      if (typeof discharge.finalBillAmount !== "number") {
        return { ownerRole: UserRole.FRONT_DESK, task: "Final itemized bill" };
      }
      return { ownerRole: UserRole.FRONT_DESK, task: "Discharge review" };
    }
    case WorkflowStage.SUBMIT_CLAIM:
      return { ownerRole: UserRole.TPA_DESK, task: "Final claim submission" };
    case WorkflowStage.SETTLE_CLOSE:
      return { ownerRole: UserRole.TPA_DESK, task: "Claim settlement & UTR" };
    default:
      return { ownerRole: null, task: "Claim closed" };
  }
}

function formatDepartment(role: UserRole | null): string {
  if (role === null) return "Claims team";
  return {
    [UserRole.ADMIN]: "Admin",
    [UserRole.FRONT_DESK]: "Front Desk",
    [UserRole.CLINICAL]: "Clinical",
    [UserRole.TPA_DESK]: "TPA Desk",
  }[role];
}

function stepStatus(
  claim: JourneyClaimSource,
  stageIndex: number,
  currentIndex: number,
): JourneyStatus {
  if (claim.isClosed) return "completed";
  if (stageIndex < currentIndex) return "completed";
  if (stageIndex === currentIndex) return "current";
  return "upcoming";
}

function dateLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function toJourneySteps(claim: JourneyClaimSource, currentIndex: number): JourneyStep[] {
  const isClosed = isCompletedClaim(claim);
  const documentTypes = new Set((claim.documents ?? []).map((document) => document.docType));
  const verifiedDocumentCount = Number(documentTypes.has("ID_PROOF")) + Number(documentTypes.has("POLICY_CARD"));
  const diagnosis = claim.stageData?.discharge?.diagnosis ??
    claim.stageData?.treatMonitor?.diagnosis ??
    claim.stageData?.preAuthorize?.diagnosis ??
    claim.stageData?.assessVerify?.diagnosis ??
    claim.encounter.diagnosis;
  const preAuth = claim.stageData?.preAuthorize;
  const settlement = claim.stageData?.settleClose;

  return [
    {
      key: "register",
      label: "Patient registered",
      status: stepStatus({ ...claim, isClosed }, 0, currentIndex),
      meta: `${dateLabel(new Date(claim.encounter.admissionDate))}${claim.encounter.wardDepartment ? ` · ${claim.encounter.wardDepartment}` : ""}`,
      group: null,
    },
    {
      key: "verify",
      label: "KYC & policy verified",
      status: stepStatus({ ...claim, isClosed }, 1, currentIndex),
      meta: `${verifiedDocumentCount} of 2 docs${claim.policy.policyNumber ? ` · Policy #${claim.policy.policyNumber}` : ""}`,
      group: null,
    },
    {
      key: "estimate",
      label: currentIndex === 1 ? "Waiting for Clinical to add treatment estimate" : "Clinical estimate",
      status: currentIndex === 1 && !isClosed
        ? "current"
        : stepStatus({ ...claim, isClosed }, 2, currentIndex),
      meta: diagnosis
        ? `${diagnosis}${claim.encounter.estimatedAmount !== undefined ? ` · Est. ${claim.encounter.estimatedAmount.toLocaleString()}` : ""}`
        : "Provisional diagnosis & cost required",
      group: null,
    },
    {
      key: "preauth",
      label: "Pre-authorization",
      status: stepStatus({ ...claim, isClosed }, 3, currentIndex),
      meta: preAuth?.preAuthStatus
        ? `${preAuth.preAuthStatus}${preAuth.preAuthRefNumber ? ` · Ref ${preAuth.preAuthRefNumber}` : ""}`
        : "Awaiting estimate",
      group: null,
    },
    {
      key: "treat",
      label: "Treatment & monitoring",
      status: stepStatus({ ...claim, isClosed }, 4, currentIndex),
      meta: claim.stageData?.treatMonitor?.clinicalNotes ? "Clinical notes recorded" : "Inpatient notes",
      group: null,
    },
    {
      key: "discharge_bill",
      label: "Discharge summary & final bill",
      status: stepStatus({ ...claim, isClosed }, 5, currentIndex),
      meta: claim.stageData?.discharge?.finalBillAmount !== undefined
        ? `Final bill ${claim.stageData.discharge.finalBillAmount.toLocaleString()}`
        : "Summary + itemized bill",
      group: null,
    },
    {
      key: "submit_claim",
      label: "Final claim submitted",
      status: stepStatus({ ...claim, isClosed }, 6, currentIndex),
      meta: claim.stageData?.submitClaim?.claimSubmissionRef
        ? `Ref ${claim.stageData.submitClaim.claimSubmissionRef}`
        : "Packet dispatch",
      group: "SETTLEMENT",
    },
    {
      key: "insurer_audit",
      label: "Insurer audit & query check",
      status: currentIndex >= 6 || isClosed
        ? "completed"
        : "upcoming",
      meta: claim.stageData?.submitClaim?.insurerQueryNote || (currentIndex >= 6 ? "Insurer review complete" : currentIndex >= 5 ? "Awaiting insurer review" : "Pending submission"),
      group: "SETTLEMENT",
    },
    {
      key: "payout",
      label: "Payout & UTR recorded",
      status: currentIndex === 6 && !isClosed
        ? "current"
        : isClosed
          ? "completed"
          : "upcoming",
      meta: settlement?.settledAmount !== undefined
        ? `${settlement.settledAmount.toLocaleString()}${settlement.settlementRef ? ` · UTR ${settlement.settlementRef}` : ""}`
        : "Settlement amount",
      group: "SETTLEMENT",
    },
    {
      key: "closed",
      label: "Claim closed",
      status: isClosed ? "completed" : "upcoming",
      meta: claim.closedAt ? `Closed ${dateLabel(new Date(claim.closedAt))}` : "",
      group: null,
    },
  ];
}

export async function getPatientClaimJourneys(
  user: AuthenticatedUser,
  status: JourneyViewStatus = "active",
) {
  const userId = new Types.ObjectId(user.userId);
  const hospitalId = new Types.ObjectId(user.hospitalId);
  const completedQuery = {
    $or: [
      { isClosed: true },
      { stage: WorkflowStage.SETTLE_CLOSE },
      { stage: "CLOSED" },
    ],
  };
  const activeQuery = {
    isClosed: { $ne: true },
    stage: { $nin: [WorkflowStage.SETTLE_CLOSE, "CLOSED"] },
  };
  const claimsQuery = status === "completed"
    ? { hospitalId, ...completedQuery }
    : { hospitalId, ...activeQuery };

  const claimsQueryBuilder = ClaimCase.find(claimsQuery)
    .select("patient encounter policy stage stageData isClosed documents createdAt updatedAt closedAt")
    .sort(status === "completed" ? { closedAt: -1, updatedAt: -1 } : { updatedAt: -1 })
    .lean<JourneyClaimSource[]>();
  const linkedPatientClaimsQuery = status === "active"
    ? ClaimCase.find({
      hospitalId,
      isClosed: { $ne: true },
      stage: { $nin: [WorkflowStage.SETTLE_CLOSE, "CLOSED"] },
    }).select("patientRecordId patient.patientId").lean()
    : Promise.resolve([]);
  const [claims, linkedPatientClaims] = await Promise.all([
    claimsQueryBuilder.exec(),
    linkedPatientClaimsQuery,
  ]);
  const linkedPatientRecordIds = linkedPatientClaims
    .map((claim) => claim.patientRecordId?.toString())
    .filter((id): id is string => Boolean(id));
  const linkedPatientUhids = linkedPatientClaims
    .map((claim) => claim.patient?.patientId)
    .filter((id): id is string => Boolean(id));
  const unclaimedPatients = status === "active"
    ? await Patient.find({
      hospitalId,
      _id: { $nin: linkedPatientRecordIds },
      uhid: { $nin: linkedPatientUhids },
    })
      .select("uhid fullName dateOfBirth age gender address createdAt")
      .sort({ updatedAt: -1 })
      .lean<RegisteredPatientJourneySource[]>()
      .exec()
    : [];

  const claimIds = claims.map((claim) => claim._id);
  const unreadByClaim = claimIds.length > 0
    ? await ChatMessage.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          hospitalId,
          caseId: { $in: claimIds },
          senderId: { $ne: userId },
          readReceipts: { $ne: userId },
        },
      },
      { $group: { _id: "$caseId", count: { $sum: 1 } } },
    ])
    : [];
  const unreadCounts = new Map(unreadByClaim.map(({ _id, count }) => [_id.toString(), count]));

  const claimJourneys = claims.map((claim) => {
    const effectiveStage = claim.stage === WorkflowStage.REGISTER
      ? WorkflowStage.ASSESS_VERIFY
      : claim.stage;
    const effectiveClaim = { ...claim, stage: effectiveStage };
    const currentIndex = WORKFLOW_STAGES.indexOf(effectiveStage);
    const isClosed = isCompletedClaim(claim);
    const { ownerRole, task } = resolvePendingOwnership(effectiveClaim);
    const isMyTurn = !isClosed && ownerRole !== null && user.role === ownerRole;
    const insurerTpa = [...new Map(
      [claim.policy.tpa, claim.policy.insurer]
        .filter((value): value is string => Boolean(value?.trim()))
        .map((value) => [value.toLocaleLowerCase(), value]),
    ).values()].join(" · ");
    const createdYear = new Date(claim.createdAt).getFullYear();
    const claimNumber = `CLM-${createdYear}-${claim._id.toString().slice(-6).toUpperCase()}`;

    return {
      claimId: claim._id.toString(),
      claimNumber,
      stage: effectiveStage,
      patientName: claim.patient.name,
      uhid: claim.patient.patientId ?? "",
      insurerTpa: insurerTpa || "Insurer / TPA not recorded",
      tpaName: claim.policy.tpa ?? (insurerTpa || "TPA not recorded"),
      diagnosis: claim.stageData?.discharge?.diagnosis ??
        claim.stageData?.treatMonitor?.diagnosis ??
        claim.stageData?.preAuthorize?.diagnosis ??
        claim.stageData?.assessVerify?.diagnosis ??
        claim.encounter.diagnosis ??
        "Diagnosis pending",
      ward: claim.encounter.wardDepartment ?? "",
      unreadChatCount: unreadCounts.get(claim._id.toString()) ?? 0,
      isMyTurn,
      statusLabel: isClosed
        ? "Claim closed"
        : isMyTurn
          ? `Your Action Required — ${task}`
          : `${task} is pending at ${formatDepartment(ownerRole)}`,
      pendingDepartment: ownerRole,
      actionUrl: `/claims/${claim._id.toString()}?tab=${actionTabs[effectiveStage] ?? "overview"}`,
      steps: toJourneySteps({ ...effectiveClaim, isClosed }, currentIndex),
      claimedAmount: claim.stageData?.submitClaim?.claimedAmount ??
        claim.stageData?.discharge?.finalBillAmount ??
        claim.encounter.estimatedAmount ??
        null,
      settledAmount: claim.stageData?.settleClose?.settledAmount ?? null,
      utrReference: claim.stageData?.settleClose?.settlementRef ?? null,
      closedAt: isClosed
        ? (claim.closedAt ?? claim.updatedAt).toISOString()
        : null,
    };
  });

  const patientJourneys = unclaimedPatients.map((patient) => {
    const patientId = patient._id.toString();
    const canStartClaim = user.role === UserRole.TPA_DESK;
    return {
      claimId: `patient-${patientId}`,
      claimNumber: "Awaiting Claim",
      stage: WorkflowStage.REGISTER,
      patientName: patient.fullName,
      uhid: patient.uhid,
      insurerTpa: "Pending TPA",
      tpaName: "Pending TPA",
      diagnosis: "Registered — Claim not started",
      ward: "Pending Admission",
      unreadChatCount: 0,
      isMyTurn: canStartClaim,
      statusLabel: canStartClaim ? "Action Required — Initiate Claim" : "Insurance / TPA Desk pending — Initiate Claim",
      pendingDepartment: UserRole.TPA_DESK,
      actionLabel: "Start Claim →",
      actionUrl: `/claims?startPatient=${encodeURIComponent(patientId)}`,
      isAwaitingClaim: true,
      patientProfile: {
        patientId,
        fullName: patient.fullName,
        uhid: patient.uhid,
        dateOfBirth: patient.dateOfBirth ? patient.dateOfBirth.toISOString().slice(0, 10) : undefined,
        age: patient.age,
        gender: patient.gender,
        address: patient.address,
      },
      steps: [
        { key: "register", label: "Patient identity & Aadhaar verified", status: "completed" as const, meta: dateLabel(new Date(patient.createdAt)), group: null },
        { key: "assess", label: "Clinical encounter pending claim initiation", status: "upcoming" as const, meta: "Profile & encounter", group: null },
        { key: "preauth", label: "Action Required — Initiate Claim", status: "current" as const, meta: "Capture payer", group: null },
        { key: "treatment", label: "Treat & monitor", status: "upcoming" as const, meta: "Pending", group: null },
        { key: "discharge", label: "Discharge", status: "upcoming" as const, meta: "Pending", group: null },
        { key: "submit", label: "Submit claim", status: "upcoming" as const, meta: "Pending", group: null },
        { key: "settle", label: "Settle & close", status: "upcoming" as const, meta: "Pending", group: null },
      ],
      claimedAmount: null,
      settledAmount: null,
      utrReference: null,
      closedAt: null,
    };
  });

  return [...claimJourneys, ...patientJourneys];
}
