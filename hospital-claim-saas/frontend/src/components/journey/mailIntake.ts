/** Creates patients from the documents that new senders email in. */
import { axiosClient } from "../../api/axiosClient";
import { readAadhaarImage } from "../../lib/ocr/aadhaar";
import { extractFromDocument } from "../../lib/ocr/documentText";
import { readableName } from "../../lib/files";
import { loadImage } from "../../lib/ocr/imagePrep";
import { isIdName, patientFromDocuments, type PatientDraft, type ReadDocument } from "../../lib/ocr/patientDetails";
import { looksLikeAadhaar } from "../../lib/ocr/stageExtractors";
import type { JourneyEmail, PatientMatch } from "../../types/journey";
import { extractJourney } from "./autoExtract";
import { errorMessage, failureDetails, isNoLongerWaiting } from "./ui";

const maximumDocuments = 10;
const emailsPerRun = 3;

/** What the documents say, and which of them could not be read. */
export type EmailDraft = PatientDraft & { unread: string[] };

const drafts = new Map<string, Promise<EmailDraft>>();
const unreadable = new Map<string, string[]>();
const matches = new Map<string, PatientMatch>();
const notes = new Map<string, string>();
const attempted = new Set<string>();
let running = false;

export const intakeNote = (emailId: string): string => notes.get(emailId) ?? "";
export const patientMatch = (emailId: string): PatientMatch | undefined => matches.get(emailId);
export const unreadFiles = (emailId: string): string[] => unreadable.get(emailId) ?? [];
export const clearMatch = (emailId: string): void => { matches.delete(emailId); notes.delete(emailId); };

/** Drops everything held about an email that is no longer waiting. */
export function forgetEmail(emailId: string): void {
  clearMatch(emailId);
  drafts.delete(emailId);
  unreadable.delete(emailId);
}

export async function findRegistered(uhid: string): Promise<PatientMatch | null> {
  const { data } = await axiosClient.get<{ found: boolean } & Partial<PatientMatch>>("/patients/match", { params: { uhid } });
  return data.found ? data as PatientMatch : null;
}

export function noteMatch(emailId: string, match: PatientMatch): void {
  matches.set(emailId, match);
  notes.set(emailId, `This ID number is already registered to ${match.fullName}. Attach the documents to them instead of registering again.`);
}

/** Reads the email's documents and checks whether their ID number is already registered. */
export async function checkEmail(email: JourneyEmail): Promise<{ draft: EmailDraft; match: PatientMatch | null }> {
  const draft = await draftFor(email);
  const match = draft.uhid ? await findRegistered(draft.uhid) : null;
  if (match) noteMatch(email._id, match);
  return { draft, match };
}

async function readDraft(email: JourneyEmail): Promise<EmailDraft> {
  const documents: ReadDocument[] = [];
  const unread: string[] = [];
  const readable = email.attachments
    .map((item, index) => ({ ...item, index }))
    .filter((item) => !item.skipped && readableName.test(item.name))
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
    } catch (failure) {
      if (isNoLongerWaiting((await failureDetails(failure)).code)) throw failure;
      unread.push(item.name);
    }
  }
  if (unread.length) unreadable.set(email._id, unread);
  else unreadable.delete(email._id);
  return { ...patientFromDocuments(documents, email.body), unread };
}

/** The reading of an email's documents. Only a complete one is kept, so a failed one is tried again. */
export function draftFor(email: JourneyEmail): Promise<EmailDraft> {
  let draft = drafts.get(email._id);
  if (!draft) {
    draft = readDraft(email);
    drafts.set(email._id, draft);
    draft.then((result) => { if (result.unread.length) drafts.delete(email._id); }, () => drafts.delete(email._id));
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

const identified = new Set<string>();
let identifying = false;

/**
 * Reads the documents of hospital and insurer mail that is waiting because its patient could not be told
 * from the email itself. When they name exactly one active patient, the server files it there.
 */
export async function identifyHeldMail(): Promise<void> {
  if (identifying) return;
  identifying = true;
  try {
    const { data } = await axiosClient.get<JourneyEmail[]>("/gmail/unmatched");
    const held = data.filter((email) => (email.senderType === "HOSPITAL" || email.senderType === "INSURER") && !email.registering && !identified.has(email._id) &&
      email.attachments.some((item) => !item.skipped && readableName.test(item.name)));
    for (const email of held.slice(0, emailsPerRun)) {
      identified.add(email._id);
      const texts: Array<{ index: number; text: string }> = [];
      for (const [index, item] of email.attachments.entries()) {
        if (item.skipped || !readableName.test(item.name) || texts.length >= maximumDocuments) continue;
        try {
          const { data: file } = await axiosClient.get<Blob>(`/gmail/unmatched/${email._id}/attachments/${index}`, { responseType: "blob" });
          const result = await extractFromDocument(file, email.senderType === "INSURER" ? "preauth" : "billing");
          if (result.rawText.trim()) texts.push({ index, text: result.rawText.slice(0, 60000) });
        } catch {
          // An attachment that cannot be read leaves the email for a person.
        }
      }
      if (texts.length === 0) continue;
      const { data: result } = await axiosClient.post<{ journeyId?: string }>(`/gmail/unmatched/${email._id}/identify`, { texts }).catch(() => ({ data: {} as { journeyId?: string } }));
      announce("mail-updated");
      if (!result.journeyId) continue;
      announce("claims-updated");
      // The text read here is kept with the documents, so the stages are filled now rather than when something is next read.
      void extractJourney(result.journeyId).catch(() => undefined);
    }
  } finally {
    identifying = false;
  }
}

/** Reads waiting mail. With auto-registration on, creates each patient whose name and ID number are both found. */
export async function registerFromWaitingMail(autoRegister: boolean): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { data } = await axiosClient.get<JourneyEmail[]>("/gmail/unmatched");
    // Oldest first.
    // Patients' own mail is included: a returning patient whose earlier claim is finished has no open journey to file it on.
    const waiting = data.filter((email) => (email.senderType === "UNKNOWN" || email.senderType === "PATIENT") && email.attachments.length > 0 && !email.registering && !attempted.has(email._id)).reverse();
    for (const email of waiting.slice(0, emailsPerRun)) {
      attempted.add(email._id);
      notes.set(email._id, "Reading the documents…");
      announce("mail-updated");
      try {
        // The ID number is checked first, whoever sent the email.
        const { draft, match } = await checkEmail(email);
        if (match) continue;
        if (email.senderType !== "UNKNOWN") {
          if (draft.uhid) notes.set(email._id, "The documents carry an ID number that is not registered. They may belong to someone else.");
          else notes.delete(email._id);
          continue;
        }
        if (!autoRegister) {
          notes.set(email._id, "Waiting for your review. Click Register New Patient to check the documents and details.");
          continue;
        }
        if (draft.unread.length) {
          notes.set(email._id, "Not registered automatically, because not every document could be read.");
          continue;
        }
        if (!draft.fullName || !draft.uhid) {
          const missing = [!draft.fullName && "full name", !draft.uhid && "12-digit ID number"].filter(Boolean).join(" and ");
          notes.set(email._id, `Not registered automatically: no ${missing} could be read. Use Register New Patient to complete it.`);
          continue;
        }
        const age = ageOn(draft.dateOfBirth);
        const response = await axiosClient.post<{ patientName: string; filed: boolean; filingError?: string }>(`/gmail/unmatched/${email._id}/register`, {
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
        if (response.data.filed) window.dispatchEvent(new CustomEvent("patient-from-mail", { detail: response.data.patientName }));
        else {
          const match = await findRegistered(draft.uhid).catch(() => null);
          if (match) matches.set(email._id, match);
          notes.set(email._id, `${response.data.filingError} Use Attach to try again.`);
        }
        announce("claims-updated");
      } catch (failure) {
        const { code, existingPatient: existing } = await failureDetails(failure);
        if (isNoLongerWaiting(code) || code === "IN_PROGRESS") {
          notes.delete(email._id);
          continue;
        }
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
