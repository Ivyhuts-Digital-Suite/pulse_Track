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
  /** Stage 2 waits for stage 1 to be verified. */
  locked?: boolean;
}

export interface JourneySnapshot {
  hasClaim: boolean;
  /** Claims closed before the journey existed stay closed. */
  claimClosed: boolean;
  data: JourneyData;
  files: Array<{ stage: number; kind: FileKind; verified: boolean }>;
}

/** Someone outside the hospital whom a journey is waiting on, so that nobody on staff has anything to do yet. */
export type WaitingOn = "HOSPITAL" | "INSURER";

export interface JourneyProgress {
  stages: StageView[];
  currentStage: StageNumber;
  closed: boolean;
  /** Paused during review: nobody has a task on it until it is resumed. */
  onHold: boolean;
  /** Stages 1 and 2 are verified, so the claim can be confirmed. */
  reviewComplete: boolean;
  /** The desk that owns the step the journey is on. */
  pendingRole: UserRole | null;
  waitingOn: WaitingOn | null;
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

export function hospitalStage(snapshot: JourneySnapshot): "NOT_REQUESTED" | "REQUESTED" | "PARTIAL" | "READY" | "COMPLETE" {
  const set = documentSet(snapshot, 2, requiredHospitalKinds);
  if (set.verified === set.total) return "COMPLETE";
  // Partly received only while a required document is still missing.
  if (set.present === set.total) return "READY";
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
  const closed = Boolean(data.collection) || Boolean(data.rejection) || snapshot.claimClosed;
  const onHold = Boolean(data.hold) && !closed;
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

  const collect: [string, string, StageTone] = data.rejection
    ? ["REJECTED_AT_REVIEW", "Rejected at review", "denied"]
    : data.collection
    ? data.collection.outcome === "SETTLED_INSURANCE"
      ? ["SETTLED_INSURANCE", "Settled via Insurance", "done"]
      : ["COLLECTED_PATIENT", "Collected from Patient", "done"]
    : snapshot.claimClosed
      ? ["CLOSED", "Claim closed", "done"]
      : ["PENDING", "Pending Collection", "pending"];

  const views: Array<[string, string, StageTone]> = [
    [patient, { MISSING: "Documents missing", RECEIVED: "Ready to save", VERIFIED: "Verified" }[patient], patient === "VERIFIED" ? "done" : patient === "RECEIVED" ? "attention" : "pending"],
    [hospital, { NOT_REQUESTED: "Not requested", REQUESTED: "Requested", PARTIAL: "Partly received", READY: "Ready to save", COMPLETE: "Complete" }[hospital], hospital === "COMPLETE" ? "done" : hospital === "PARTIAL" || hospital === "READY" ? "attention" : "pending"],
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
    const locked = number === 2 && !closed && patient !== "VERIFIED";
    return { number, title: stageTitles[number], state, label, tone: settled, ...(locked ? { locked } : {}) };
  });

  const reviewComplete = patient === "VERIFIED" && hospital === "COMPLETE";
  return { stages, currentStage, closed, onHold, reviewComplete, patientBalance: balance, ...pendingWork(snapshot, currentStage, closed || onHold, onHold, patient, hospital, insurer) };
}

function pendingWork(
  snapshot: JourneySnapshot,
  stage: StageNumber,
  stopped: boolean,
  onHold: boolean,
  patient: string,
  hospital: string,
  insurer: InsurerState,
): { pendingRole: UserRole | null; waitingOn: WaitingOn | null; task: string } {
  // Only a closed journey is finished. A rejected claim still has the patient to tell and money to collect.
  if (stopped) return { pendingRole: null, waitingOn: null, task: onHold ? "On hold" : "Journey complete" };
  const at = (pendingRole: UserRole, task: string, waitingOn: WaitingOn | null = null) => ({ pendingRole, waitingOn, task });
  switch (stage) {
    case 1:
      return at(UserRole.TPA_DESK, patient === "RECEIVED" ? "Verify patient documents" : "Collect patient documents");
    case 2:
      // Clinical checks the hospital's documents; the claim itself is then confirmed and created by the TPA desk.
      if (hospital === "COMPLETE") return at(UserRole.TPA_DESK, "Confirm the claim");
      if (hospital === "PARTIAL") return at(UserRole.CLINICAL, "Complete the hospital documents");
      if (hospital === "READY") return at(UserRole.CLINICAL, "Verify and save hospital documents");
      return hospital === "REQUESTED"
        ? at(UserRole.CLINICAL, "Waiting for hospital documents", "HOSPITAL")
        : at(UserRole.CLINICAL, "Request hospital documents");
    case 3:
      if (insurer === "NOT_SUBMITTED") return at(UserRole.TPA_DESK, "Submit claim to insurer");
      if (insurer === "QUERY") return at(UserRole.TPA_DESK, "Answer insurer query");
      return snapshot.data.insurer?.suggestion
        ? at(UserRole.TPA_DESK, "Confirm insurer reply")
        : at(UserRole.TPA_DESK, "Awaiting insurer reply", "INSURER");
    case 4:
      return at(UserRole.TPA_DESK, "Record insurer payment");
    case 5:
      return at(UserRole.TPA_DESK, "Notify patient of denial");
    default:
      return at(UserRole.TPA_DESK, insurer === "APPROVED" ? "Confirm settlement" : "Collect from patient");
  }
}

/**
 * Whether it is this person's turn: the journey is open, is not just waiting on the hospital or the insurer,
 * and its step belongs to their desk. An administrator can take any step.
 */
export function isMyTurn(progress: Pick<JourneyProgress, "closed" | "pendingRole" | "waitingOn">, role: UserRole): boolean {
  if (progress.closed || progress.pendingRole === null || progress.waitingOn !== null) return false;
  return role === UserRole.ADMIN || role === progress.pendingRole;
}

const stageRoles: Record<StageNumber, readonly UserRole[]> = {
  1: [UserRole.TPA_DESK],
  2: [UserRole.CLINICAL, UserRole.TPA_DESK],
  3: [UserRole.TPA_DESK],
  4: [UserRole.TPA_DESK],
  5: [UserRole.TPA_DESK],
  6: [UserRole.TPA_DESK],
};

export function canEditStage(role: UserRole, stage: StageNumber): boolean {
  return role === UserRole.ADMIN || stageRoles[stage].includes(role);
}
