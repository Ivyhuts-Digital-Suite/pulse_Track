import { transaction, type Queryable } from "../../config/db";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { countUnreadByCase } from "../../repositories/chat.repository";
import { listTenantClaims, type ClaimRecord } from "../../repositories/claim.repository";
import { listContacts, listJourneyEmails, type EmailContact } from "../../repositories/email.repository";
import {
  attachClaimToPatientJourney,
  insertFile,
  insertJourney,
  listFiles,
  listImportedDocumentIds,
  listJourneys,
  listLegacyStepFields,
  type JourneyFileRecord,
  type JourneyRecord,
} from "../../repositories/journey.repository";
import { findTenantPatient, listTenantPatients, type PatientRecord } from "../../repositories/patient.repository";
import { findTenantClaim } from "../../repositories/claim.repository";
import { userSummaries } from "../../repositories/shared";
import { UserRole } from "../../types/workflow.types";
import { driveAccess } from "../drive/drive.access";
import { gmailAccess } from "../gmail/gmail.access";
import { legacyData, legacyPlacement } from "./journey.legacy";
import { isIdCard } from "./journey.idcards";
import { canEditStage, deriveJourney, insurerState, isMyTurn } from "./journey.state";
import type { StageNumber } from "./journey.types";

const stageNumbers: StageNumber[] = [1, 2, 3, 4, 5, 6];

export const claimCreatorRoles = [UserRole.ADMIN, UserRole.TPA_DESK];

export function claimNumber(claim: Pick<ClaimRecord, "_id" | "createdAt">): string {
  return `CLM-${new Date(claim.createdAt).getFullYear()}-${claim._id.slice(-6).toUpperCase()}`;
}

export function patientEmailOf(journey: JourneyRecord, patient: PatientRecord | undefined | null): string | undefined {
  return (journey.data.patientEmail ?? patient?.email)?.toLowerCase() || undefined;
}

function samePatient(claim: ClaimRecord, patient: PatientRecord): boolean {
  return claim.patientRecordId === patient._id || claim.patient.patientId === patient.uhid;
}

/** Links a new claim to the patient's waiting journey, or starts a journey for it. */
export async function attachClaimJourney(claim: ClaimRecord, patientId: string | undefined, client: Queryable): Promise<void> {
  if (patientId && await attachClaimToPatientJourney(claim.hospitalId, patientId, claim._id, client)) return;
  await insertJourney({ hospitalId: claim.hospitalId, patientId, claimId: claim._id }, client);
}

/**
 * Creates the journeys that are missing: for claims and patients that predate the journey,
 * and copies across any claim documents not yet shown on one. Safe to run repeatedly.
 */
export async function ensureJourneys(hospitalId: string): Promise<void> {
  const [claims, patients, journeys] = await Promise.all([
    listTenantClaims(hospitalId),
    listTenantPatients(hospitalId),
    listJourneys(hospitalId),
  ]);
  const claimJourneys = new Set(journeys.map((journey) => journey.claimId).filter(Boolean));
  const patientJourneys = new Set(journeys.map((journey) => journey.patientId).filter(Boolean));
  let changed = false;

  for (const claim of claims.filter((item) => !claimJourneys.has(item._id))) {
    const patient = patients.find((item) => samePatient(claim, item));
    await transaction(async (client) => {
      if (patient && !claim.isClosed && await attachClaimToPatientJourney(hospitalId, patient._id, claim._id, client)) return;
      const data = legacyData(claim, await listLegacyStepFields(claim._id, client));
      await insertJourney({ hospitalId, patientId: patient?._id, claimId: claim._id, data }, client);
    });
    if (patient) patientJourneys.add(patient._id);
    changed = true;
  }

  for (const patient of patients) {
    if (patientJourneys.has(patient._id) || claims.some((claim) => samePatient(claim, patient))) continue;
    await insertJourney({ hospitalId, patientId: patient._id });
    changed = true;
  }

  const documented = claims.filter((claim) => claim.documents.length > 0);
  if (documented.length === 0) return;
  const imported = await listImportedDocumentIds(hospitalId);
  const pending = documented.flatMap((claim) => claim.documents.filter((document) => !imported.has(document._id)).map((document) => ({ claim, document })));
  if (pending.length === 0) return;
  const current = changed ? await listJourneys(hospitalId) : journeys;
  for (const { claim, document } of pending) {
    const journey = current.find((item) => item.claimId === claim._id);
    if (!journey) continue;
    await insertFile({
      journeyId: journey._id,
      ...legacyPlacement(document),
      originalName: document.originalName,
      mimeType: document.mimeType,
      size: document.size,
      content: null,
      source: document.source ?? "OPERATOR",
      claimDocumentId: document._id,
      uploadedBy: document.uploadedBy,
      uploadedAt: new Date(document.uploadedAt),
    });
  }
}

export function summarize(
  journey: JourneyRecord,
  claim: ClaimRecord | undefined,
  patient: PatientRecord | undefined,
  files: JourneyFileRecord[],
  unread: number,
  user: AuthenticatedUser,
) {
  const progress = deriveJourney({
    hasClaim: Boolean(claim),
    claimClosed: Boolean(claim && (claim.isClosed || (claim.stage as string) === "CLOSED")),
    data: journey.data,
    files,
  });
  const fields = journey.data.fields ?? {};
  const insurerTpa = [...new Map(
    [claim?.policy.tpa, claim?.policy.insurer, fields["1"]?.insurerName]
      .filter((value): value is string => Boolean(value?.trim()))
      .map((value) => [value.toLocaleLowerCase(), value]),
  ).values()].slice(0, 2).join(" · ");
  const myTurn = isMyTurn(progress, user.role);
  const departments: Record<UserRole, string> = { ADMIN: "Admin", CLINICAL: "Clinical Team", TPA_DESK: "TPA / Insurance Desk" };
  const collection = journey.data.collection;
  const legacySettled = claim?.stageData?.settleClose;

  return {
    journeyId: journey._id,
    tag: journey.tag,
    claimId: claim?._id ?? null,
    claimNumber: claim ? claimNumber(claim) : "Awaiting Claim",
    patientRecordId: journey.patientId ?? null,
    patientName: claim?.patient.name ?? patient?.fullName ?? "Unknown patient",
    uhid: claim?.patient.patientId ?? patient?.uhid ?? "",
    patientEmail: patientEmailOf(journey, patient) ?? null,
    insurerTpa: insurerTpa || "Insurer / TPA not recorded",
    policyNumber: claim?.policy.policyNumber || fields["1"]?.policyNumber || "",
    diagnosis: fields["2"]?.diagnosis ?? claim?.stageData?.discharge?.diagnosis ?? claim?.encounter.diagnosis ??
      journey.data.draft?.diagnosis ?? "Diagnosis pending",
    ward: claim?.encounter.wardDepartment ?? "",
    unreadChatCount: unread,
    stages: progress.stages,
    currentStage: progress.currentStage,
    closed: progress.closed,
    pendingDepartment: progress.pendingRole,
    waitingOn: progress.waitingOn,
    task: progress.task,
    statusLabel: progress.closed
      ? journey.data.rejection ? "Rejected at review" : "Journey complete"
      : progress.onHold
        ? `On hold: ${journey.data.hold!.reason}`
      : progress.waitingOn
        ? `Waiting on ${progress.waitingOn === "HOSPITAL" ? "hospital" : "insurer"}`
        : myTurn
          ? `Your Action Required — ${progress.task}`
          : `Task pending at ${departments[progress.pendingRole!]} — ${progress.task}`,
    isMyTurn: myTurn,
    hasDraft: !claim && Boolean(journey.data.draft),
    insurerState: insurerState(journey.data),
    onHold: progress.onHold,
    holdReason: journey.data.hold?.reason ?? null,
    rejectionReason: journey.data.rejection?.reason ?? null,
    reviewComplete: progress.reviewComplete,
    // A claim counts once its patient and hospital documents are verified, or once it has been completed.
    claimConfirmed: Boolean(claim) && (progress.closed || progress.reviewComplete),
    claimedAmount: journey.data.insurer?.claimedAmount ?? claim?.encounter.estimatedAmount ?? null,
    approvedAmount: journey.data.insurer?.approvedAmount ?? null,
    settledAmount: collection?.insuranceAmount ?? journey.data.payment?.amount ?? legacySettled?.settledAmount ?? null,
    patientBalance: progress.patientBalance ?? null,
    patientCollected: collection?.patientAmount ?? null,
    outcome: collection?.outcome ?? (journey.data.rejection ? "REJECTED_AT_REVIEW" as const : null),
    utrReference: collection?.utr || journey.data.payment?.utr || legacySettled?.settlementRef || null,
    closedAt: progress.closed ? collection?.at ?? (claim?.closedAt ?? claim?.updatedAt)?.toISOString() ?? null : null,
    updatedAt: journey.updatedAt.toISOString(),
  };
}

export type JourneySummary = ReturnType<typeof summarize>;

export async function listSummaries(user: AuthenticatedUser): Promise<JourneySummary[]> {
  await ensureJourneys(user.hospitalId);
  const [journeys, claims, patients] = await Promise.all([
    listJourneys(user.hospitalId),
    listTenantClaims(user.hospitalId),
    listTenantPatients(user.hospitalId),
  ]);
  const [files, unread] = await Promise.all([
    listFiles(journeys.map((journey) => journey._id)),
    countUnreadByCase(user.hospitalId, claims.map((claim) => claim._id), user.userId),
  ]);
  const claimById = new Map(claims.map((claim) => [claim._id, claim]));
  const patientById = new Map(patients.map((patient) => [patient._id, patient]));
  const filesByJourney = new Map<string, JourneyFileRecord[]>();
  for (const file of files) {
    const list = filesByJourney.get(file.journeyId);
    if (list) list.push(file);
    else filesByJourney.set(file.journeyId, [file]);
  }
  return journeys.map((journey) => summarize(
    journey,
    journey.claimId ? claimById.get(journey.claimId) : undefined,
    journey.patientId ? patientById.get(journey.patientId) : undefined,
    filesByJourney.get(journey._id) ?? [],
    journey.claimId ? unread.get(journey.claimId) ?? 0 : 0,
    user,
  ));
}

export async function loadParties(journey: JourneyRecord, client?: Queryable) {
  const [claim, patient] = await Promise.all([
    journey.claimId ? findTenantClaim(journey.claimId, journey.hospitalId, { client }) : null,
    journey.patientId ? findTenantPatient(journey.patientId, journey.hospitalId) : null,
  ]);
  return { claim: claim ?? undefined, patient: patient ?? undefined };
}

/** The configured contact whose name matches the claim's insurer or TPA, or the only one there is. */
export function suggestedContact(contacts: EmailContact[], kind: EmailContact["kind"], names: string[]): string {
  const options = contacts.filter((contact) => contact.kind === kind);
  const wanted = names.map((name) => name.trim().toLowerCase()).filter(Boolean);
  const named = options.find((contact) => wanted.some((name) => contact.name.toLowerCase().includes(name) || name.includes(contact.name.toLowerCase())));
  return named?.email ?? (options.length === 1 ? options[0].email : "");
}

export async function journeyDetail(journey: JourneyRecord, user: AuthenticatedUser) {
  const [{ claim, patient }, files, emails, contacts] = await Promise.all([
    loadParties(journey),
    listFiles([journey._id]),
    listJourneyEmails(journey._id),
    listContacts(journey.hospitalId),
  ]);
  const unread = claim ? await countUnreadByCase(journey.hospitalId, [claim._id], user.userId) : new Map<string, number>();
  const people = await userSummaries(files.map((file) => file.uploadedBy ?? "").filter(Boolean));
  const access = gmailAccess(user);
  const drive = driveAccess(user);
  const data = { ...journey.data };
  const summary = summarize(journey, claim, patient, files, claim ? unread.get(claim._id) ?? 0 : 0, user);

  // Content that came from the mailbox is only shown to accounts with Gmail access.
  if (!access.allowed) {
    if (data.draft) data.draft = { detectedAt: data.draft.detectedAt, messageId: "", subject: "" };
    if (data.insurer?.suggestion) data.insurer = { ...data.insurer, suggestion: undefined };
  }

  return {
    ...summary,
    data,
    files: files.map(({ driveFileId, driveLink, ...file }) => {
      const hidden = (file.source === "EMAIL" && !access.allowed) || (Boolean(driveFileId) && !drive.allowed);
      return {
        ...file,
        idCard: isIdCard(file, claim?.patient.patientId ?? patient?.uhid ?? ""),
        storage: driveFileId ? "DRIVE" as const : "DATABASE" as const,
        driveLink: hidden ? null : driveLink ?? null,
        ...(hidden ? { originalName: file.source === "EMAIL" ? "Email attachment" : "Document", rawText: "", fields: {} } : {}),
        hidden,
        uploadedBy: file.uploadedBy ? people.get(file.uploadedBy)?.name ?? null : null,
      };
    }),
    emails: access.allowed ? emails : [],
    hiddenEmails: access.allowed ? 0 : emails.length,
    editableStages: stageNumbers.filter((stage) => canEditStage(user.role, stage)),
    canCreateClaim: claimCreatorRoles.includes(user.role),
    gmail: access,
    contacts,
    suggestedRecipients: {
      hospital: data.hospital?.requestedTo ?? suggestedContact(contacts, "HOSPITAL", []),
      insurer: data.insurer?.submittedTo ?? suggestedContact(contacts, "INSURER", [claim?.policy.insurer ?? "", claim?.policy.tpa ?? ""]),
    },
    claim: claim
      ? {
          encounter: claim.encounter,
          policy: claim.policy,
          createdAt: claim.createdAt,
        }
      : null,
    patient: patient
      ? { dateOfBirth: patient.dateOfBirth, age: patient.age, gender: patient.gender, address: patient.address }
      : claim?.patient ?? null,
  };
}
