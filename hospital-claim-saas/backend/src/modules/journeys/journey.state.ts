import { UserRole } from "../../types/workflow.types";
import {
  requiredHospitalKinds,
  requiredPatientKinds,
  stageTitles,
  type FileKind,
  type InsurerState,
  type JourneyData,
  type StageNumber,
} from "./journey.types";

/** How a stage is drawn on the journey path. */
export type StageTone = "done" | "current" | "attention" | "denied" | "pending" | "na";

export interface StageView {
  number: StageNumber;
  title: string;
  state: string;
  label: string;
  tone: StageTone;
}

export interface JourneySnapshot {
  hasClaim: boolean;
  /** Claims closed before the journey existed stay closed. */
  claimClosed: boolean;
  data: JourneyData;
  files: Array<{ stage: number; kind: FileKind; verified: boolean }>;
}

export interface JourneyProgress {
  stages: StageView[];
  currentStage: StageNumber;
  closed: boolean;
  pendingRole: UserRole | null;
  task: string;
  patientBalance?: number;
}

export function insurerState(data: JourneyData): InsurerState {
  return data.insurer?.state ?? "NOT_SUBMITTED";
}

/** The amount the patient owes after a full or partial rejection. */
export function patientBalance(data: JourneyData): number | undefined {
  const state = insurerState(data);
  if (state !== "REJECTED" && state !== "PARTIAL") return undefined;
  if (data.denial?.payableAmount !== undefined) return data.denial.payableAmount;
  const claimed = data.insurer?.claimedAmount;
  if (claimed === undefined) return undefined;
  return state === "REJECTED" ? claimed : Math.max(claimed - (data.insurer?.approvedAmount ?? 0), 0);
}

function documentSet(snapshot: JourneySnapshot, stage: number, required: readonly FileKind[]) {
  const files = snapshot.files.filter((file) => file.stage === stage);
  const present = required.filter((kind) => files.some((file) => file.kind === kind));
  const verified = required.filter((kind) => files.some((file) => file.kind === kind && file.verified));
  return { present: present.length, verified: verified.length, total: required.length };
}

export function patientStage(snapshot: JourneySnapshot): "MISSING" | "RECEIVED" | "VERIFIED" {
  const set = documentSet(snapshot, 1, requiredPatientKinds);
  if (set.verified === set.total) return "VERIFIED";
  return set.present === set.total ? "RECEIVED" : "MISSING";
}

export function hospitalStage(snapshot: JourneySnapshot): "NOT_REQUESTED" | "REQUESTED" | "PARTIAL" | "COMPLETE" {
  const set = documentSet(snapshot, 2, requiredHospitalKinds);
  if (set.verified === set.total) return "COMPLETE";
  if (set.present > 0) return "PARTIAL";
  return snapshot.data.hospital?.requestedAt ? "REQUESTED" : "NOT_REQUESTED";
}

const insurerLabels: Record<InsurerState, [string, StageTone]> = {
  NOT_SUBMITTED: ["Not submitted", "pending"],
  SUBMITTED: ["Submitted, awaiting reply", "current"],
  QUERY: ["Query raised", "attention"],
  REPLIED: ["Query answered, awaiting reply", "current"],
  APPROVED: ["Approved", "done"],
  PARTIAL: ["Partially approved", "attention"],
  REJECTED: ["Rejected", "denied"],
};

export function deriveJourney(snapshot: JourneySnapshot): JourneyProgress {
  const { data } = snapshot;
  const insurer = insurerState(data);
  const patient = patientStage(snapshot);
  const hospital = hospitalStage(snapshot);
  const closed = Boolean(data.collection) || snapshot.claimClosed;
  const decided = insurer === "APPROVED" || insurer === "PARTIAL" || insurer === "REJECTED";
  const denied = insurer === "REJECTED" || insurer === "PARTIAL";
  const notified = Boolean(data.denial?.notifiedAt);
  const paid = Boolean(data.payment);
  const balance = patientBalance(data);

  let currentStage: StageNumber;
  if (closed) currentStage = 6;
  else if (insurer === "NOT_SUBMITTED") currentStage = patient !== "VERIFIED" ? 1 : hospital !== "COMPLETE" || !snapshot.hasClaim ? 2 : 3;
  else if (!decided) currentStage = 3;
  else if (insurer !== "REJECTED" && !paid) currentStage = 4;
  else if (denied && !notified) currentStage = 5;
  else currentStage = 6;

  const claim: [string, string, StageTone] = paid
    ? ["PAID", "Funds disbursed", "done"]
    : insurer === "REJECTED"
      ? ["PATIENT_PAY", "Moved to patient pay", "denied"]
      : decided
        ? ["AWAITING_PAYMENT", "Awaiting payment", "current"]
        : ["WAITING", "Awaiting insurer decision", "pending"];

  const denial: [string, string, StageTone] = !denied
    ? ["NOT_APPLICABLE", "Not applicable", "na"]
    : notified
      ? ["NOTIFIED", "Patient notified", "done"]
      : ["NOTICE_PENDING", "Patient notice pending", "denied"];

  const collect: [string, string, StageTone] = data.collection
    ? data.collection.outcome === "SETTLED_INSURANCE"
      ? ["SETTLED_INSURANCE", "Settled via Insurance", "done"]
      : ["COLLECTED_PATIENT", "Collected from Patient", "done"]
    : snapshot.claimClosed
      ? ["CLOSED", "Claim closed", "done"]
      : ["PENDING", "Pending Collection", "pending"];

  const views: Array<[string, string, StageTone]> = [
    [patient, { MISSING: "Documents missing", RECEIVED: "Received, verify", VERIFIED: "Verified" }[patient], patient === "VERIFIED" ? "done" : patient === "RECEIVED" ? "attention" : "pending"],
    [hospital, { NOT_REQUESTED: "Not requested", REQUESTED: "Requested", PARTIAL: "Partly received", COMPLETE: "Complete" }[hospital], hospital === "COMPLETE" ? "done" : hospital === "PARTIAL" ? "attention" : "pending"],
    [insurer, ...insurerLabels[insurer]],
    claim,
    denial,
    collect,
  ];

  const stages = views.map(([state, label, tone], index) => {
    const number = (index + 1) as StageNumber;
    // The stage the journey is waiting on is highlighted, unless it already carries a warning.
    const highlighted = !closed && number === currentStage && (tone === "pending" || tone === "done") ? "current" : tone;
    // Once the journey is closed, the unpaid part of a partial approval has been dealt with.
    const settled = closed && number === 3 && insurer === "PARTIAL" ? "done" : highlighted;
    return { number, title: stageTitles[number], state, label, tone: settled };
  });

  return { stages, currentStage, closed, patientBalance: balance, ...pendingWork(snapshot, currentStage, closed, patient, hospital, insurer) };
}

function pendingWork(
  snapshot: JourneySnapshot,
  stage: StageNumber,
  closed: boolean,
  patient: string,
  hospital: string,
  insurer: InsurerState,
): { pendingRole: UserRole | null; task: string } {
  if (closed) return { pendingRole: null, task: "Journey complete" };
  switch (stage) {
    case 1:
      return { pendingRole: UserRole.FRONT_DESK, task: patient === "RECEIVED" ? "Verify patient documents" : "Collect patient documents" };
    case 2:
      if (hospital === "COMPLETE") return { pendingRole: UserRole.TPA_DESK, task: "Confirm the claim" };
      if (hospital === "PARTIAL") return { pendingRole: UserRole.CLINICAL, task: "Complete and verify hospital documents" };
      return { pendingRole: UserRole.CLINICAL, task: hospital === "REQUESTED" ? "Waiting for hospital documents" : "Request hospital documents" };
    case 3:
      if (insurer === "NOT_SUBMITTED") return { pendingRole: UserRole.TPA_DESK, task: "Submit claim to insurer" };
      if (insurer === "QUERY") return { pendingRole: UserRole.TPA_DESK, task: "Answer insurer query" };
      return { pendingRole: UserRole.TPA_DESK, task: snapshot.data.insurer?.suggestion ? "Confirm insurer reply" : "Awaiting insurer reply" };
    case 4:
      return { pendingRole: UserRole.TPA_DESK, task: "Record insurer payment" };
    case 5:
      return { pendingRole: UserRole.TPA_DESK, task: "Notify patient of denial" };
    default:
      return { pendingRole: UserRole.TPA_DESK, task: insurer === "APPROVED" ? "Confirm settlement" : "Collect from patient" };
  }
}

const stageRoles: Record<StageNumber, readonly UserRole[]> = {
  1: [UserRole.FRONT_DESK, UserRole.TPA_DESK],
  2: [UserRole.CLINICAL, UserRole.FRONT_DESK, UserRole.TPA_DESK],
  3: [UserRole.TPA_DESK],
  4: [UserRole.TPA_DESK],
  5: [UserRole.TPA_DESK],
  6: [UserRole.TPA_DESK, UserRole.FRONT_DESK],
};

export function canEditStage(role: UserRole, stage: StageNumber): boolean {
  return role === UserRole.ADMIN || stageRoles[stage].includes(role);
}
