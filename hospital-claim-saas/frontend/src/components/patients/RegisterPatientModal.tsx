import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { Eye, Lock, Upload, X } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import { maximumFileSize } from "../../data/documents";
import { acceptedFiles, docxType, formatList, mimeTypeOf, needsFrame, previewBlob, readableName, withType } from "../../lib/files";
import { readAadhaarImage } from "../../lib/ocr/aadhaar";
import { extractFromDocument } from "../../lib/ocr/documentText";
import { compressImage } from "../../lib/ocr/imagePrep";
import { isIdName, patientFromDocuments, type PatientDraft } from "../../lib/ocr/patientDetails";
import { clearMatch, findRegistered, type EmailDraft } from "../journey/mailIntake";
import { errorMessage, failureDetails, goneMessage, isNoLongerWaiting, secondaryClass } from "../journey/ui";
import type { EmailContact, GmailStatus, PatientMatch } from "../../types/journey";
import { loadImage } from "../../lib/ocr/imagePrep";
import { closeDelay, showSuccess } from "../../lib/toast";

interface PatientData {
  fullName: string;
  dateOfBirth: string;
  age: string;
  gender: "MALE" | "FEMALE" | "OTHER" | "";
  address: string;
  uhid: string;
}

interface Props {
  onClose: () => void;
  /** Called when something was saved. The message says what, when it is not a plain registration. */
  onRegistered: (message?: string) => void;
  wardOptions?: string[];
  insurerOptions?: string[];
  diagnosisOptions?: string[];
  /** Set when registering from a waiting email; the form starts with what its documents say. */
  fromEmail?: {
    id: string;
    address: string;
    draft: PatientDraft & { unread?: string[] };
    attachments: Array<{ name: string; mimeType: string; skipped?: string }>;
    /** Reads the documents again after some could not be read. */
    reread: () => Promise<EmailDraft>;
    /** The email turned out to have been filed or dismissed elsewhere. */
    onGone: (message: string) => void;
    /** Called once the email is filed on a patient, so that its list can drop it at once. */
    onFiled?: () => void;
  };
}

function calculateAge(dateOfBirth: string): string {
  if (!dateOfBirth) return "";
  const dob = new Date(`${dateOfBirth}T00:00:00`);
  if (Number.isNaN(dob.getTime())) return "";
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  if (today.getMonth() < dob.getMonth() || (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate())) age -= 1;
  return String(Math.max(0, age));
}

/** Whether an attachment was copied from the mailbox in a form that can be shown. */
const previewable = (attachment: { name: string; skipped?: string }): boolean => !attachment.skipped && readableName.test(attachment.name);

const tabClass = (active: boolean): string =>
  `max-w-full truncate rounded-full border px-3 py-1 text-[11px] font-medium ${active ? "border-line-strong bg-surface-3 text-ink" : "border-line bg-surface text-muted hover:bg-surface-2"}`;

/** The attachment shown first: an ID document when one is recognisable by name. */
function emailDocumentIndex(attachments: Array<{ name: string; skipped?: string }>): number {
  const readable = attachments.map((item, index) => ({ ...item, index })).filter(previewable);
  return (readable.find((item) => isIdName(item.name)) ?? readable[0])?.index ?? -1;
}

/** The attachments with ID documents first, each keeping its place in the email. */
function idPapersFirst<T extends { name: string }>(attachments: T[]): Array<{ item: T; index: number }> {
  return attachments.map((item, index) => ({ item, index })).sort((a, b) => Number(isIdName(b.item.name)) - Number(isIdName(a.item.name)));
}

/** Policy details read from the email's documents, shown for review before anything is saved. */
const policyInputs = [
  { key: "policyNumber", label: "Policy Number" },
  { key: "insurerName", label: "Insurer / TPA Name" },
  { key: "memberId", label: "Member ID" },
  { key: "sumInsured", label: "Sum Insured" },
] as const;

type PolicyData = Record<(typeof policyInputs)[number]["key"], string>;

function policyFrom(fields: Record<string, string> | undefined): PolicyData {
  return { policyNumber: fields?.policyNumber ?? "", insurerName: fields?.insurerName ?? "", memberId: fields?.memberId ?? "", sumInsured: fields?.sumInsured ?? "" };
}

function formatEditableAadhaar(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 12);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
}

export function RegisterPatientModal({ onClose, onRegistered, wardOptions: _wardOptions, insurerOptions: _insurerOptions, diagnosisOptions: _diagnosisOptions, fromEmail }: Props) {
  const [patient, setPatient] = useState<PatientData>(() => {
    const draft = fromEmail?.draft;
    return {
      fullName: draft?.fullName ?? "",
      dateOfBirth: draft?.dateOfBirth ?? "",
      age: calculateAge(draft?.dateOfBirth ?? ""),
      gender: draft?.gender ?? "",
      address: draft?.address ?? "",
      uhid: formatEditableAadhaar(draft?.uhid ?? ""),
    };
  });
  const [scanning, setScanning] = useState(false);
  const [ocrError, setOcrError] = useState("");
  const [extractionStatus, setExtractionStatus] = useState("");
  const [imagePreviewUrl, setImagePreviewUrl] = useState("");
  const [previewType, setPreviewType] = useState("");
  const [previewName, setPreviewName] = useState("");
  /** Where the document in the left pane came from. */
  const [source, setSource] = useState<"EMAIL" | "UPLOAD" | null>(null);
  /** A file the operator chose in place of the email's document; saved to stage 1 after registration. */
  const [replacement, setReplacement] = useState<File | null>(null);
  const [loadingEmailDocument, setLoadingEmailDocument] = useState(false);
  const [policy, setPolicy] = useState<PolicyData>(() => policyFrom(fromEmail?.draft.fields));
  /** Which of the email's attachments is in the left pane. */
  const [shownAttachment, setShownAttachment] = useState<number | null>(null);
  const emailDocuments = useRef(new Map<number, Blob>());
  const documentRequest = useRef(0);
  /** Set once something is saved but there is still something to tell the operator. */
  const [finished, setFinished] = useState(false);
  const [success, setSuccess] = useState("");
  /** The new patient whose email documents still have to be filed. */
  const [unfiled, setUnfiled] = useState<string | null>(null);
  /** ID numbers that were read from a document, as opposed to typed. */
  const [readIds, setReadIds] = useState<string[]>(() => fromEmail?.draft.uhid ? [fromEmail.draft.uhid] : []);
  const [found, setFound] = useState<{ uhid: string; patient: PatientMatch } | null>(null);
  const [unread, setUnread] = useState<string[]>(fromEmail?.draft.unread ?? []);
  const [rereading, setRereading] = useState(false);
  const [failedPreview, setFailedPreview] = useState<number | null>(null);
  const [chosenImage, setChosenImage] = useState<File | null>(null);
  const idDigits = patient.uhid.replace(/\D/g, "");
  const idWasRead = readIds.includes(idDigits);
  /** The registered patient who already has the ID number on the form. */
  const duplicate = !finished && found?.uhid === idDigits ? found.patient : null;
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [ocrCompleted, setOcrCompleted] = useState(false);
  const [email, setEmail] = useState(fromEmail?.address ?? "");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  /** The hospital addresses to choose from while the operator is asked about the document request. */
  const [asking, setAsking] = useState<{ hospitals: EmailContact[]; chosen: string } | null>(null);
  const hospitals = useRef<Promise<EmailContact[]> | null>(null);

  // Whom the document request could go to. Empty when this account cannot send mail.
  useEffect(() => {
    hospitals.current = (async () => {
      const { data: status } = await axiosClient.get<GmailStatus>("/gmail/status");
      if (!status.allowed || !status.configured) return [];
      return (await axiosClient.get<EmailContact[]>("/gmail/contacts")).data.filter((contact) => contact.kind === "HOSPITAL");
    })().catch(() => []);
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanSequenceRef = useRef(0);
  useEffect(() => () => {
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
  }, [imagePreviewUrl]);

  // A complete ID number, typed or read, is checked against the registered patients.
  useEffect(() => {
    if (idDigits.length !== 12) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      findRegistered(idDigits)
        .then((match) => { if (!cancelled) setFound(match ? { uhid: idDigits, patient: match } : null); })
        // Registration itself still refuses a number that is already registered.
        .catch(() => undefined);
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [idDigits]);

  /** Shows a file in the left pane, unless another has been asked for while it was being prepared. */
  async function showFile(file: Blob, name: string, from: "EMAIL" | "UPLOAD", request = documentRequest.current): Promise<void> {
    const view = await previewBlob(file, mimeTypeOf({ name, type: file.type }) || "image/jpeg");
    if (documentRequest.current !== request) return;
    setImagePreviewUrl(URL.createObjectURL(view));
    setPreviewType(view.type || mimeTypeOf({ name, type: file.type }) || "image/jpeg");
    setPreviewName(name);
    setSource(from);
  }

  /** Puts one of the email's attachments in the left pane. */
  async function showAttachment(index: number): Promise<void> {
    if (!fromEmail) return;
    const request = ++documentRequest.current;
    const name = fromEmail.attachments[index].name;
    setShownAttachment(index);
    setFailedPreview(null);
    setOcrError("");
    setExtractionStatus("");
    setOcrCompleted(false);
    try {
      let file = emailDocuments.current.get(index);
      if (!file) {
        setImagePreviewUrl("");
        setSource(null);
        setLoadingEmailDocument(true);
        file = (await axiosClient.get<Blob>(`/gmail/unmatched/${fromEmail.id}/attachments/${index}`, { responseType: "blob" })).data;
        emailDocuments.current.set(index, file);
      }
      if (documentRequest.current === request) await showFile(file, name, "EMAIL", request);
    } catch (failure) {
      const { code, message } = await failureDetails(failure);
      if (documentRequest.current !== request) return;
      if (isNoLongerWaiting(code)) {
        fromEmail.onGone(goneMessage(code));
        return;
      }
      setImagePreviewUrl("");
      setSource(null);
      setFailedPreview(index);
      setOcrError(`"${name}" could not be shown${message ? `: ${message}` : ""}. Retry, or open it in Gmail to check it.`);
    } finally {
      if (documentRequest.current === request) setLoadingEmailDocument(false);
    }
  }

  function showReplacement(): void {
    if (!replacement) return;
    documentRequest.current += 1;
    setLoadingEmailDocument(false);
    setShownAttachment(null);
    setOcrError("");
    void showFile(replacement, replacement.name, "UPLOAD").catch(() => setOcrError("The file could not be shown."));
  }

  /** Reads the email's documents again and fills whatever is still empty. */
  async function readAgain(): Promise<void> {
    if (!fromEmail) return;
    setRereading(true);
    setError("");
    try {
      const draft = await fromEmail.reread();
      setPatient((previous) => {
        const dateOfBirth = previous.dateOfBirth || draft.dateOfBirth;
        return {
          fullName: previous.fullName || draft.fullName,
          uhid: previous.uhid || formatEditableAadhaar(draft.uhid),
          dateOfBirth,
          age: previous.age || calculateAge(dateOfBirth),
          gender: previous.gender || draft.gender,
          address: previous.address || draft.address,
        };
      });
      setPolicy((previous) => {
        const read = policyFrom(draft.fields);
        return Object.fromEntries(policyInputs.map(({ key }) => [key, previous[key] || read[key]])) as PolicyData;
      });
      if (draft.uhid) setReadIds((previous) => [...previous, draft.uhid]);
      setUnread(draft.unread);
    } catch (failure) {
      const { code } = await failureDetails(failure);
      if (isNoLongerWaiting(code)) fromEmail.onGone(goneMessage(code));
      else setError(errorMessage(failure, "The documents could not be read. Try again."));
    } finally {
      setRereading(false);
    }
  }

  // Shows the email's ID document first.
  useEffect(() => {
    if (!fromEmail) return;
    const index = emailDocumentIndex(fromEmail.attachments);
    if (index >= 0) void showAttachment(index);
    return () => { documentRequest.current += 1; };
  }, [fromEmail?.id]);

  /** A PDF or Word document chosen on the form is read for the patient's details. */
  async function readText(file: File): Promise<void> {
    const scanId = ++scanSequenceRef.current;
    setScanning(true);
    setOcrError("");
    setOcrCompleted(false);
    try {
      const result = await extractFromDocument(file, "eligibility");
      if (scanSequenceRef.current !== scanId) return;
      const details = patientFromDocuments([{ name: file.name, text: result.rawText, fields: result.fields }], "");
      if (details.uhid) setReadIds((previous) => [...previous, details.uhid]);
      setPatient((previous) => ({
        ...previous,
        fullName: details.fullName || previous.fullName,
        uhid: details.uhid ? formatEditableAadhaar(details.uhid) : previous.uhid,
        dateOfBirth: details.dateOfBirth || previous.dateOfBirth,
        age: details.dateOfBirth ? calculateAge(details.dateOfBirth) : previous.age,
        gender: details.gender || previous.gender,
        address: details.address || previous.address,
      }));
      // Policy details only fill gaps, so nothing already checked is replaced.
      setPolicy((previous) => {
        const read = policyFrom(details.fields);
        return Object.fromEntries(policyInputs.map(({ key }) => [key, previous[key] || read[key]])) as PolicyData;
      });
      const extracted = [details.fullName && "Name", details.uhid && "ID No.", details.dateOfBirth && "DOB"].filter(Boolean);
      setExtractionStatus(extracted.length ? `Extracted: ${extracted.join(", ")}` : "Nothing new could be read; please verify the fields");
      setOcrCompleted(extracted.length > 0);
    } catch {
      if (scanSequenceRef.current === scanId) setOcrError("The document could not be read. A password-protected file has to be saved without the password. You can enter the details manually.");
    } finally {
      if (scanSequenceRef.current === scanId) setScanning(false);
    }
  }

  async function chooseFile(selected: File): Promise<void> {
    const file = withType(selected);
    if (!mimeTypeOf(file)) {
      setOcrError(`Upload a ${formatList} file.`);
      return;
    }
    if (file.type === "application/pdf" || file.type === docxType) {
      if (file.size > maximumFileSize) {
        setOcrError("PDF and Word files must be 4 MB or smaller.");
        return;
      }
      documentRequest.current += 1;
      setLoadingEmailDocument(false);
      setShownAttachment(null);
      setFailedPreview(null);
      if (fromEmail) setReplacement(file);
      else {
        // A new document starts the form afresh.
        setChosenImage(file);
        setReadIds([]);
        setPatient({ fullName: "", dateOfBirth: "", age: "", gender: "", address: "", uhid: "" });
      }
      await showFile(file, file.name, "UPLOAD").catch(() => setImagePreviewUrl(""));
      await readText(file);
      return;
    }
    if (fromEmail) {
      documentRequest.current += 1;
      setLoadingEmailDocument(false);
      setShownAttachment(null);
      setPreviewName(file.name);
      setSource("UPLOAD");
      setReplacement(file);
    }
    await scanFile(file);
  }

  async function scanFile(file: File): Promise<void> {
    const scanId = ++scanSequenceRef.current;
    setChosenImage(file);
    setFailedPreview(null);
    setImagePreviewUrl("");
    setPreviewName(file.name);
    setScanning(true);
    setOcrError("");
    setExtractionStatus("");
    setOcrCompleted(false);
    if (!fromEmail) setPatient({ fullName: "", dateOfBirth: "", age: "", gender: "", address: "", uhid: "" });
    try {
      const view = await previewBlob(file);
      if (scanSequenceRef.current !== scanId) return;
      setImagePreviewUrl(URL.createObjectURL(view));
      setPreviewType(view.type);
      const card = await readAadhaarImage(await loadImage(view));
      if (scanSequenceRef.current !== scanId) return;
      if (card.uhid) setReadIds((previous) => [...previous, card.uhid.replace(/\D/g, "")]);
      const extracted = [
        card.fullName ? "Name" : "",
        card.dateOfBirth ? "DOB" : "",
        card.gender ? "Gender" : "",
        card.address ? "Address" : "",
        card.uhid ? (card.uhidChecked ? "Aadhaar No." : "Aadhaar No. (check digit failed, verify)") : "",
      ].filter(Boolean);
      setPatient((previous) => ({
        ...previous,
        fullName: card.fullName || previous.fullName,
        dateOfBirth: card.dateOfBirth || previous.dateOfBirth,
        gender: card.gender || previous.gender,
        address: card.address || previous.address,
        age: card.dateOfBirth ? calculateAge(card.dateOfBirth) : previous.age,
        uhid: card.uhid || previous.uhid,
      }));
      setExtractionStatus(extracted.length
        ? extracted.length >= 3 ? `Extracted: ${extracted.join(", ")}` : `Partial scan — extracted ${extracted.join(", ")}; please verify remaining fields`
        : "Partial scan — please verify remaining fields");
      setOcrCompleted(true);
    } catch {
      if (scanSequenceRef.current === scanId) setOcrError("Automatic Aadhaar scanning failed. You can enter the details manually.");
    } finally {
      if (scanSequenceRef.current === scanId) setScanning(false);
    }
  }

  function removeImage(): void {
    scanSequenceRef.current += 1;
    documentRequest.current += 1;
    setShownAttachment(null);
    setLoadingEmailDocument(false);
    setScanning(false);
    setImagePreviewUrl("");
    setPreviewType("");
    setPreviewName("");
    setSource(null);
    setReplacement(null);
    setChosenImage(null);
    setFailedPreview(null);
    if (!fromEmail) setReadIds([]);
    // Details read from the email's documents stay; the operator can still edit them.
    if (!fromEmail) setPatient({ fullName: "", dateOfBirth: "", age: "", gender: "", address: "", uhid: "" });
    setExtractionStatus("");
    setOcrCompleted(false);
    setOcrError("");
    setIsPreviewOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function chooseReplacementImage(): void {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file) void chooseFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (file && !submitting) void chooseFile(file);
  }

  /** Saves a file the operator chose on the form to a journey's stage 1. */
  async function saveToStageOne(journeyId: string, chosen: File): Promise<void> {
    const file = chosen.type.startsWith("image/") ? await compressImage(chosen, maximumFileSize) : chosen;
    const form = new FormData();
    form.append("stage", "1");
    form.append("kind", "GOV_ID");
    form.append("file", file);
    await axiosClient.post(`/journeys/${journeyId}/files`, form, { headers: { "Content-Type": "multipart/form-data" } });
  }

  /** Shows what succeeded, then closes after a moment. */
  function finishWith(message: string, notice?: string): void {
    setError("");
    setSuccess(message);
    setFinished(true);
    showSuccess(message);
    window.setTimeout(() => {
      onRegistered(notice);
      onClose();
    }, closeDelay);
  }

  /** Says what was saved and what was not, and leaves the form open so that it is read. */
  function stopWithWarning(message: string, notice: string): void {
    window.dispatchEvent(new CustomEvent("claims-updated"));
    onRegistered(notice);
    setFinished(true);
    setError(message);
  }

  async function failed(failure: unknown, fallback: string): Promise<void> {
    const { code, existingPatient } = await failureDetails(failure);
    if (fromEmail && isNoLongerWaiting(code)) {
      fromEmail.onGone(goneMessage(code));
      return;
    }
    if (existingPatient) {
      const uhid = patient.uhid.replace(/\D/g, "");
      const match = await findRegistered(uhid).catch(() => null);
      if (match) setFound({ uhid, patient: match });
    }
    setError(errorMessage(failure, fallback));
  }

  async function registerPatient(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (finished) {
      onClose();
      return;
    }
    if (duplicate || asking) return;
    if (idDigits.length !== 12) {
      setError("Enter or extract a valid 12-digit Aadhaar number for the Patient UHID.");
      return;
    }
    setError("");
    setSubmitting(true);
    const options = await hospitals.current ?? [];
    if (options.length === 0) {
      await save("");
      return;
    }
    // Nothing is saved or sent until the operator answers.
    setAsking({ hospitals: options, chosen: options[0].email });
    setSubmitting(false);
  }

  /** Registers the patient, writing to the hospital only when an address is given. */
  async function save(hospitalEmail: string): Promise<void> {
    setAsking(null);
    if (duplicate) {
      setSubmitting(false);
      return;
    }
    if (idDigits.length !== 12 || !patient.fullName.trim()) {
      setError("A full name and a valid 12-digit Aadhaar number are required.");
      setSubmitting(false);
      return;
    }
    const request = hospitalEmail ? { requestHospital: true, hospitalEmail } : { requestHospital: false };
    const notRequested = "The request to the hospital could not be arranged. Send it from stage 2 once stage 1 is verified.";
    setSubmitting(true);
    setError("");
    try {
      const details = {
        uhid: idDigits,
        fullName: patient.fullName.trim(),
        ...(patient.dateOfBirth ? { dateOfBirth: patient.dateOfBirth } : {}),
        ...(patient.age ? { age: Number(patient.age) } : {}),
        ...(patient.gender ? { gender: patient.gender } : {}),
        ...(patient.address ? { address: patient.address } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        // Only a number taken from a document counts as read; a typed or corrected one is manual.
        verificationMethod: idWasRead ? "OCR" : "MANUAL",
      };
      if (!fromEmail) {
        const { data } = await axiosClient.post<{ hospitalRequest: string }>("/patients", { ...details, ...request });
        if (hospitalEmail && data.hospitalRequest !== "QUEUED") {
          // The pages that opened this form close it when told, so they are told once the warning has been read.
          window.dispatchEvent(new CustomEvent("claims-updated"));
          setFinished(true);
          setError(`The patient was registered. ${notRequested}`);
          return;
        }
      } else {
        // Registering files every attachment of the email on stage 1 and resolves the email.
        // What the operator reviewed is saved, including fields they cleared.
        const reviewed = Object.fromEntries(policyInputs.map(({ key }) => [key, policy[key].trim()]).filter(([, value]) => value));
        // A detail the documents offered and the operator removed must not be filled in again.
        const cleared = policyInputs.map(({ key }) => key).filter((key) => fromEmail.draft.fields[key] && !policy[key].trim());
        const { data } = await axiosClient.post<{ journeyId: string; patientId: string; filed: boolean; filingError?: string; hospitalRequest: string }>(`/gmail/unmatched/${fromEmail.id}/register`, { patient: details, fields: { ...reviewed, patientName: details.fullName }, cleared, reviewed: true, ...request });
        const hospitalError = hospitalEmail && data.hospitalRequest !== "QUEUED" ? ` ${notRequested}` : "";
        if (data.filed) fromEmail.onFiled?.();
        let replacementError = "";
        if (replacement) {
          try {
            await saveToStageOne(data.journeyId, replacement);
          } catch (uploadError) {
            replacementError = ` Your replacement file was not saved: ${errorMessage(uploadError, "upload failed")}. Upload it on stage 1.`;
          }
        }
        if (!data.filed) {
          setUnfiled(data.patientId);
          // The queue now shows the email as this patient's, not as a match for an existing one.
          window.dispatchEvent(new CustomEvent("mail-updated"));
          stopWithWarning(`${data.filingError ?? "The patient was registered, but the email's documents could not be filed yet."}${replacementError}${hospitalError}`, "The patient was registered, but the email's documents were not filed yet.");
          return;
        }
        if (replacementError || hospitalError) {
          stopWithWarning(`The patient was registered and the email's documents filed.${replacementError}${hospitalError}`, "The patient was registered and the email's documents filed.");
          return;
        }
      }
      window.dispatchEvent(new CustomEvent("claims-updated"));
      finishWith(fromEmail ? "Patient registered and the email's documents filed." : "Patient registered.");
    } catch (requestError) {
      await failed(requestError, "Unable to register the patient. Check the required fields and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  /** Files the email that could not be filed when its patient was registered. */
  async function retryFiling(): Promise<void> {
    if (!fromEmail || !unfiled) return;
    setSubmitting(true);
    setError("");
    try {
      await axiosClient.post(`/gmail/unmatched/${fromEmail.id}/attach`, { patientId: unfiled, newEpisode: false });
      clearMatch(fromEmail.id);
      fromEmail.onFiled?.();
      window.dispatchEvent(new CustomEvent("claims-updated"));
      finishWith("The email's documents are now filed on stage 1.", "The email's documents are now filed on stage 1.");
    } catch (requestError) {
      await failed(requestError, "The documents still could not be filed. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  /** Adds what is on the form to the patient who already has this ID number. */
  async function attachExisting(newEpisode: boolean): Promise<void> {
    if (!duplicate) return;
    const name = duplicate.fullName;
    setSubmitting(true);
    setError("");
    try {
      if (fromEmail) {
        const { data } = await axiosClient.post<{ journeyId: string; newEpisode: boolean }>(`/gmail/unmatched/${fromEmail.id}/attach`, { patientId: duplicate.patientId, newEpisode });
        clearMatch(fromEmail.id);
        fromEmail.onFiled?.();
        const notice = `Email attached to ${name}${data.newEpisode ? " on a new claim journey" : ""}. Verify the documents on stage 1.`;
        if (replacement) {
          try {
            await saveToStageOne(data.journeyId, replacement);
          } catch (uploadError) {
            stopWithWarning(`${notice} Your replacement file was not saved: ${errorMessage(uploadError, "upload failed")}.`, notice);
            return;
          }
        }
        window.dispatchEvent(new CustomEvent("claims-updated"));
        finishWith(notice, notice);
      } else if (chosenImage && duplicate.activeJourneyId) {
        await saveToStageOne(duplicate.activeJourneyId, chosenImage);
        window.dispatchEvent(new CustomEvent("claims-updated"));
        setSuccess(`The document was added to ${name}'s stage 1.`);
        setFinished(true);
      }
    } catch (requestError) {
      await failed(requestError, `Nothing was attached to ${name}. Try again.`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-backdrop/75 p-4 backdrop-blur-[2px]" onMouseDown={(event) => event.target === event.currentTarget && !submitting && onClose()}>
      <section role="dialog" aria-modal="true" className="my-auto w-full max-w-4xl overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">Register New Patient</h2>
            <p className="mt-0.5 text-xs text-muted">Upload Aadhaar for instant OCR auto-fill or enter details manually</p>
          </div>
          <button type="button" aria-label="Close" disabled={submitting} onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full text-muted-dim hover:bg-surface-3 hover:text-muted disabled:cursor-not-allowed disabled:opacity-40"><X size={18} /></button>
        </div>
        <form onSubmit={(event) => void registerPatient(event)} aria-busy={submitting}>
          {/* Nothing on the form can be changed while it is being saved. */}
          <fieldset disabled={submitting} className="m-0 min-w-0 border-0 p-0">
          <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-12">
            <div onDragOver={(event) => event.preventDefault()} onDrop={handleDrop} className="flex h-full flex-col justify-between rounded-xl border border-line bg-surface-2/80 p-4 md:col-span-5">
              <input ref={fileInputRef} type="file" accept={acceptedFiles} onChange={handleFile} className="sr-only" />
              {fromEmail && fromEmail.attachments.length > 0 && (
                <div role="tablist" aria-label="Documents in this email" className="mb-3 flex flex-wrap gap-1.5">
                  {idPapersFirst(fromEmail.attachments).map(({ item, index }) => previewable(item) && (
                    <button key={`${item.name}-${index}`} type="button" role="tab" aria-selected={shownAttachment === index} title={item.name} onClick={() => void showAttachment(index)} className={tabClass(shownAttachment === index)}>{item.name}</button>
                  ))}
                  {replacement && <button type="button" role="tab" aria-selected={source === "UPLOAD"} title={replacement.name} onClick={showReplacement} className={tabClass(source === "UPLOAD")}>Your file: {replacement.name}</button>}
                </div>
              )}
              {imagePreviewUrl ? (
                <div>
                  {source && (
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${source === "EMAIL" ? "bg-sky-50 text-sky-800" : "bg-surface-3 text-muted"}`}>{source === "EMAIL" ? "Received via Email" : "Uploaded by Operator"}</span>
                      <span className="truncate text-[11px] text-muted" title={previewName}>{previewName}</span>
                    </div>
                  )}
                  <div className="rounded-lg border border-line bg-surface p-2 shadow-sm">
                    {needsFrame(previewType)
                      ? <iframe src={imagePreviewUrl} title="Document preview" className="h-64 w-full rounded-md" />
                      : <img src={imagePreviewUrl} alt="Uploaded Aadhaar preview" className="max-h-48 w-full rounded-md object-contain" />}
                  </div>
                  <div className="mt-3 flex justify-center gap-2">
                    <button type="button" onClick={() => setIsPreviewOpen(true)} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-3"><Eye size={14} /> {fromEmail ? "Preview Full Document" : "Preview Full Image"}</button>
                    <button type="button" onClick={chooseReplacementImage} className="rounded-full border border-line-strong bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-3">Replace</button>
                    <button type="button" onClick={removeImage} className="rounded-full border border-line-strong bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-3">Remove</button>
                  </div>
                  <div className="mt-3 flex justify-center">
                    {scanning ? (
                      <p className="inline-flex items-center gap-2 rounded-full bg-surface-3 px-3 py-1.5 text-xs font-medium text-ink"><span className="h-3 w-3 animate-spin rounded-full border-2 border-line-strong border-t-transparent" />Scanning document...</p>
                    ) : ocrCompleted ? (
                      <p role="status" className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">✓ OCR Verified • {extractionStatus}</p>
                    ) : null}
                  </div>
                  {ocrError && <p className="mt-2 text-center text-xs text-amber-700">{ocrError}</p>}
                </div>
              ) : loadingEmailDocument ? (
                <p className="inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-surface p-6 text-xs font-medium text-ink"><span className="h-3 w-3 animate-spin rounded-full border-2 border-line-strong border-t-transparent" />Loading the email's document…</p>
              ) : (
                <button type="button" onClick={chooseReplacementImage} className="cursor-pointer rounded-xl border-2 border-dashed border-line-strong bg-surface p-6 text-center transition hover:border-line-strong">
                  <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-3 text-ink"><Upload size={22} /></span>
                  <span className="mt-3 block text-sm font-semibold text-ink">Upload Aadhaar Card</span>
                  <span className="mt-1 block text-xs text-muted">{formatList} • Read immediately</span>
                  <span className="mt-4 inline-flex rounded-full bg-gold px-4 py-2 text-xs font-medium text-on-gold">Browse File</span>
                </button>
              )}
              {fromEmail && !imagePreviewUrl && ocrError && (
                <div role="alert" className="mt-2 text-center text-xs text-amber-700">
                  <p>{ocrError}</p>
                  {failedPreview !== null && <button type="button" onClick={() => void showAttachment(failedPreview)} className={`${secondaryClass} mt-2`}>Retry</button>}
                </div>
              )}
              {fromEmail?.attachments.some((item) => item.skipped) && (
                <ul className="mt-3 space-y-0.5 text-[11px] text-amber-800">
                  {fromEmail.attachments.map((item, index) => item.skipped && <li key={`${item.name}-${index}`} className="break-words">{item.name}: {item.skipped}</li>)}
                </ul>
              )}
              {unread.length > 0 && (
                <div role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <p>Could not read {unread.join(", ")}. Some details may be missing.</p>
                  <button type="button" disabled={rereading} onClick={() => void readAgain()} className={`${secondaryClass} mt-2`}>{rereading ? "Reading…" : "Retry reading"}</button>
                </div>
              )}
              <p className="mt-4 flex items-center gap-1.5 text-[11px] text-muted-dim"><Lock size={12} /> Auto-fills patient profile • All fields remain editable</p>
            </div>
            <div className="space-y-4 md:col-span-7">
              <label className="block text-xs font-medium text-muted"><span className="mb-1 block">Full Name *</span><input required value={patient.fullName} onChange={(event) => setPatient((p) => ({ ...p, fullName: event.target.value }))} className="w-full rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-sm text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25" /></label>
              <label className="block text-xs font-medium text-muted"><span className="mb-1 flex items-center justify-between"><span>Patient ID / UHID (Aadhaar Number) *</span><span className="font-normal text-muted-dim">Auto-fetched or manual</span></span><input required maxLength={14} value={patient.uhid} onChange={(event) => setPatient((p) => ({ ...p, uhid: formatEditableAadhaar(event.target.value) }))} placeholder="XXXX XXXX XXXX" className="w-full rounded-lg border border-line bg-surface-2 px-3.5 py-2 font-mono text-sm tracking-wide text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25" /></label>
              {duplicate && (
                <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  <p className="font-medium">This ID number is already registered to {duplicate.fullName}.</p>
                  {fromEmail ? (
                    <>
                      <p className="mt-1">{duplicate.activeJourneyId ? "Attach this email to them instead of registering again." : "Their earlier claim is finished, so attaching starts a new claim journey."}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" onClick={() => void attachExisting(false)} className="rounded-lg bg-gold px-3 py-1.5 text-xs font-medium text-on-gold hover:bg-gold-hover disabled:opacity-60">Attach to Existing Patient ({duplicate.fullName})</button>
                        {duplicate.canStartNew && duplicate.activeJourneyId && <button type="button" onClick={() => void attachExisting(true)} className={secondaryClass}>Start New Claim</button>}
                      </div>
                    </>
                  ) : chosenImage && duplicate.activeJourneyId ? (
                    <button type="button" onClick={() => void attachExisting(false)} className="mt-2 rounded-lg bg-gold px-3 py-1.5 text-xs font-medium text-on-gold hover:bg-gold-hover disabled:opacity-60">Attach to Existing Patient ({duplicate.fullName})</button>
                  ) : (
                    <p className="mt-1">{duplicate.activeJourneyId ? "Upload their document here to attach it to them, or open their journey from Overview." : "Their earlier claim is finished. Start a new one from the Claims page."}</p>
                  )}
                </div>
              )}
              <div className="grid grid-cols-12 gap-3">
                <label className="col-span-5 block text-xs font-medium text-muted"><span className="mb-1 block">Date of Birth</span><input type="date" value={patient.dateOfBirth} onChange={(event) => { const value = event.target.value; setPatient((p) => ({ ...p, dateOfBirth: value, age: calculateAge(value) })); }} className="w-full rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-sm text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25" /></label>
                <label className="col-span-3 block text-xs font-medium text-muted"><span className="mb-1 block">Age</span><span className="relative block"><input type="number" min="0" max="130" value={patient.age} onChange={(event) => setPatient((p) => ({ ...p, age: event.target.value }))} className="w-full rounded-lg border border-line bg-surface-2 px-3.5 py-2 pr-10 text-sm text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25" /><span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-dim">yrs</span></span></label>
                <label className="col-span-4 block text-xs font-medium text-muted"><span className="mb-1 block">Gender</span><select value={patient.gender} onChange={(event) => setPatient((p) => ({ ...p, gender: event.target.value as PatientData["gender"] }))} className="w-full rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-sm text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25"><option value="">Select gender</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></select></label>
              </div>
              <label className="block text-xs font-medium text-muted"><span className="mb-1 block">Residential Address</span><textarea rows={2} value={patient.address} onChange={(event) => setPatient((p) => ({ ...p, address: event.target.value }))} className="w-full resize-none rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-sm text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25" /></label>
              <label className="block text-xs font-medium text-muted"><span className="mb-1 flex items-center justify-between"><span>Patient Email</span><span className="font-normal text-muted-dim">Optional · used for documents and notices</span></span><input type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="patient@example.com" className="w-full rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-sm text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25" /></label>
              {fromEmail && (
                <fieldset className="rounded-xl border border-line p-3">
                  <legend className="px-1 text-xs font-semibold text-ink">Policy details (saved to stage 1)</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {policyInputs.map(({ key, label }) => (
                      <label key={key} className="block text-xs font-medium text-muted"><span className="mb-1 block">{label}</span><input maxLength={200} value={policy[key]} onChange={(event) => setPolicy((previous) => ({ ...previous, [key]: event.target.value }))} placeholder="Not read from the documents" className="w-full rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-sm text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25" /></label>
                    ))}
                  </div>
                </fieldset>
              )}
              {success && <p role="status" className="text-sm text-emerald-800">{success}</p>}
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
              {unfiled && <button type="button" onClick={() => void retryFiling()} className={secondaryClass}>{submitting ? "Filing…" : "Retry filing"}</button>}
            </div>
          </div>
          </fieldset>
          {asking ? (
          <div role="group" aria-label="Document request to the hospital" className="border-t border-amber-200 bg-amber-50 px-6 py-3.5">
            <p className="text-sm font-semibold text-ink">Ask the hospital for its documents?</p>
            <p className="mt-0.5 text-xs text-muted">Stage 2 follows stage 1, so the email goes by itself once Stage 1 (Patient Documentation) is verified. It asks for the diagnosis reports, clinical notes and itemized bill still missing, and shows the patient's name with only the last four digits of the ID number.</p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
              {asking.hospitals.length > 1 ? (
                <select aria-label="Hospital to write to" value={asking.chosen} onChange={(event) => setAsking({ ...asking, chosen: event.target.value })} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs">
                  {asking.hospitals.map((contact) => <option key={contact.email} value={contact.email}>{contact.name} · {contact.email}</option>)}
                </select>
              ) : <p className="text-xs font-medium text-ink">To: {asking.hospitals[0].name} · {asking.chosen}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setAsking(null)} className={secondaryClass}>Back</button>
                <button type="button" onClick={() => void save("")} className={secondaryClass}>Register Without Sending</button>
                <button type="button" onClick={() => void save(asking.chosen)} className="rounded-lg bg-gold px-4 py-2 text-xs font-semibold text-on-gold hover:bg-gold-hover">Register &amp; Request After Stage 1</button>
              </div>
            </div>
          </div>
          ) : (
          <div className="flex items-center justify-between border-t border-line bg-surface-2/70 px-6 py-3.5">
            <p className="text-xs text-muted">ID Verification: <span className="font-medium text-muted">{source === "EMAIL" ? (idWasRead ? "Email Attachment Verified (OCR)" : idDigits ? "ID Number Entered Manually" : "Email Attachment Attached") : idWasRead ? "Aadhaar Verified (OCR)" : "Manual Entry Mode"}</span></p>
            <div className="flex items-center gap-3">
              <button type="button" disabled={submitting} onClick={onClose} className="rounded-lg border border-line bg-surface-2 px-4 py-2 text-sm font-medium text-muted hover:bg-surface-3 disabled:cursor-not-allowed disabled:opacity-40">Cancel</button>
              <button type="submit" disabled={submitting || Boolean(duplicate)} className="flex items-center gap-2 rounded-lg bg-gold px-5 py-2 text-sm font-medium text-on-gold shadow-sm hover:bg-gold-hover disabled:opacity-60">{finished ? "Close" : submitting ? "Saving…" : "Register Patient"} <span aria-hidden="true">✓</span></button>
            </div>
          </div>
          )}
        </form>
      </section>
      {isPreviewOpen && imagePreviewUrl && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-backdrop/85 p-4" onMouseDown={(event) => event.target === event.currentTarget && setIsPreviewOpen(false)}>
          <div className="relative grid max-h-full max-w-full gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
            <button type="button" aria-label="Close image preview" onClick={() => setIsPreviewOpen(false)} className="absolute -right-2 -top-2 z-10 rounded-full bg-surface p-2 text-muted shadow"><X size={18} /></button>
            {needsFrame(previewType)
              ? <iframe src={imagePreviewUrl} title="Full document preview" className="h-[85vh] w-[70vw] rounded-lg bg-surface" />
              : <img src={imagePreviewUrl} alt="Full-size Aadhaar card preview" className="max-h-[85vh] max-w-[90vw] rounded-lg bg-surface object-contain" />}
            <section className="max-h-[85vh] overflow-y-auto rounded-xl bg-surface p-4 text-ink">
              <h3 className="font-semibold">Extracted details</h3>
              <dl className="mt-3 space-y-3 text-sm">
                <div><dt className="text-xs text-muted">Full Name</dt><dd className="font-medium">{patient.fullName || "Not detected"}</dd></div>
                <div><dt className="text-xs text-muted">Date of Birth / Age</dt><dd className="font-medium">{patient.dateOfBirth || "Not detected"}{patient.age ? ` · ${patient.age} years` : ""}</dd></div>
                <div><dt className="text-xs text-muted">Gender</dt><dd className="font-medium">{patient.gender || "Not detected"}</dd></div>
                <div><dt className="text-xs text-muted">Address</dt><dd className="whitespace-pre-wrap font-medium">{patient.address || "Not detected"}</dd></div>
                <div><dt className="text-xs text-muted">Patient ID / UHID (Aadhaar Number)</dt><dd className="font-medium">{patient.uhid || "Not detected"}</dd></div>
              </dl>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
