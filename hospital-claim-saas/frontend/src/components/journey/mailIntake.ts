/** Creates patients from the documents that new senders email in. */
import { axiosClient } from "../../api/axiosClient";
import { readAadhaarImage } from "../../lib/ocr/aadhaar";
import { extractFromDocument } from "../../lib/ocr/documentText";
import { loadImage } from "../../lib/ocr/imagePrep";
import { isIdName, patientFromDocuments, type PatientDraft, type ReadDocument } from "../../lib/ocr/patientDetails";
import { looksLikeAadhaar } from "../../lib/ocr/stageExtractors";
import type { JourneyEmail } from "../../types/journey";
import { errorMessage } from "./ui";

const maximumDocuments = 4;
const emailsPerRun = 3;

/** A registered patient whose ID number was found in an email's documents. */
export interface PatientMatch {
  patientId: string;
  fullName: string;
  activeJourneyId: string | null;
  activeHasClaim: boolean;
  canStartNew: boolean;
}

const drafts = new Map<string, Promise<PatientDraft>>();
const matches = new Map<string, PatientMatch>();
const notes = new Map<string, string>();
const attempted = new Set<string>();
let running = false;

export const intakeNote = (emailId: string): string => notes.get(emailId) ?? "";
export const patientMatch = (emailId: string): PatientMatch | undefined => matches.get(emailId);
export const clearMatch = (emailId: string): void => { matches.delete(emailId); notes.delete(emailId); };

export async function findRegistered(uhid: string): Promise<PatientMatch | null> {
  const { data } = await axiosClient.get<{ found: boolean } & Partial<PatientMatch>>("/patients/match", { params: { uhid } });
  return data.found ? data as PatientMatch : null;
}

function noteMatch(emailId: string, match: PatientMatch): void {
  matches.set(emailId, match);
  notes.set(emailId, `This ID number is already registered to ${match.fullName}. Attach the documents to them instead of registering again.`);
}

/** Reads the email's documents and checks whether their ID number is already registered. */
export async function checkEmail(email: JourneyEmail): Promise<{ draft: PatientDraft; match: PatientMatch | null }> {
  const draft = await draftFor(email);
  const match = draft.uhid ? await findRegistered(draft.uhid) : null;
  if (match) noteMatch(email._id, match);
  return { draft, match };
}

async function readDraft(email: JourneyEmail): Promise<PatientDraft> {
  const documents: ReadDocument[] = [];
  const readable = email.attachments
    .map((item, index) => ({ ...item, index }))
    .filter((item) => /\.(pdf|jpe?g|png|webp)$/i.test(item.name))
    // ID papers first, since the name and number come from them.
    .sort((a, b) => Number(isIdName(b.name)) - Number(isIdName(a.name)))
    .slice(0, maximumDocuments);
  for (const item of readable) {
    try {
      const { data } = await axiosClient.get<Blob>(`/gmail/unmatched/${email._id}/attachments/${item.index}`, { responseType: "blob" });
      const result = await extractFromDocument(data, "eligibility");
      const identity = isIdName(item.name) || looksLikeAadhaar(result.rawText);
      const card = identity && data.type.startsWith("image/") ? await readAadhaarImage(await loadImage(data)) : undefined;
      documents.push({ name: item.name, text: result.rawText, fields: result.fields, card });
    } catch {
      // An unreadable document is left for the operator.
    }
  }
  return patientFromDocuments(documents, email.body);
}

export function draftFor(email: JourneyEmail): Promise<PatientDraft> {
  let draft = drafts.get(email._id);
  if (!draft) {
    draft = readDraft(email);
    drafts.set(email._id, draft);
    draft.catch(() => drafts.delete(email._id));
  }
  return draft;
}

export function ageOn(dateOfBirth: string): number | undefined {
  const born = new Date(`${dateOfBirth}T00:00:00`);
  if (!dateOfBirth || Number.isNaN(born.getTime())) return undefined;
  const today = new Date();
  const before = today.getMonth() < born.getMonth() || (today.getMonth() === born.getMonth() && today.getDate() < born.getDate());
  const age = today.getFullYear() - born.getFullYear() - Number(before);
  return age >= 0 && age <= 130 ? age : undefined;
}

const announce = (name: string): void => { window.dispatchEvent(new CustomEvent(name)); };

/** Reads waiting mail from new senders and registers each patient whose name and ID number are both found. */
export async function registerFromWaitingMail(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { data } = await axiosClient.get<JourneyEmail[]>("/gmail/unmatched");
    // Oldest first.
    // Patients' own mail is included: a returning patient whose earlier claim is finished has no open journey to file it on.
    const waiting = data.filter((email) => (email.senderType === "UNKNOWN" || email.senderType === "PATIENT") && email.attachments.length > 0 && !attempted.has(email._id)).reverse();
    for (const email of waiting.slice(0, emailsPerRun)) {
      attempted.add(email._id);
      notes.set(email._id, "Reading the documents…");
      announce("mail-updated");
      try {
        // The ID number is checked first, whoever sent the email.
        const { draft, match } = await checkEmail(email);
        if (match) continue;
        if (email.senderType !== "UNKNOWN") {
          notes.delete(email._id);
          continue;
        }
        if (!draft.fullName || !draft.uhid) {
          const missing = [!draft.fullName && "full name", !draft.uhid && "12-digit ID number"].filter(Boolean).join(" and ");
          notes.set(email._id, `Not registered automatically: no ${missing} could be read. Use Register New Patient to complete it.`);
          continue;
        }
        const age = ageOn(draft.dateOfBirth);
        const response = await axiosClient.post<{ patientName: string }>(`/gmail/unmatched/${email._id}/register`, {
          reviewed: false,
          patient: {
            fullName: draft.fullName,
            uhid: draft.uhid,
            ...(draft.dateOfBirth ? { dateOfBirth: draft.dateOfBirth } : {}),
            ...(age === undefined ? {} : { age }),
            ...(draft.gender ? { gender: draft.gender } : {}),
            ...(draft.address ? { address: draft.address } : {}),
          },
          fields: draft.fields,
        });
        notes.delete(email._id);
        window.dispatchEvent(new CustomEvent("patient-from-mail", { detail: response.data.patientName }));
        announce("claims-updated");
      } catch (failure) {
        const existing = (failure as { response?: { data?: { existingPatient?: unknown } } }).response?.data?.existingPatient;
        const draft = existing ? await draftFor(email).catch(() => null) : null;
        const match = draft?.uhid ? await findRegistered(draft.uhid).catch(() => null) : null;
        if (match) noteMatch(email._id, match);
        else notes.set(email._id, errorMessage(failure, "The patient could not be registered from this email."));
      } finally {
        announce("mail-updated");
      }
    }
  } finally {
    running = false;
  }
}
