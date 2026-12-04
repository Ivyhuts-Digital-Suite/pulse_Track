import { useCallback, useEffect, useRef, useState } from "react";
import { Inbox, RefreshCw, X } from "lucide-react";
import { createPortal } from "react-dom";
import { axiosClient } from "../../api/axiosClient";
import { needsFrame, previewBlob, readableName } from "../../lib/files";
import { RegisterPatientModal } from "../patients/RegisterPatientModal";
import { checkEmail, draftFor, forgetEmail, intakeNote, patientMatch, unreadFiles, type EmailDraft } from "./mailIntake";
import type { GmailStatus, JourneyEmail, JourneySummary, PatientMatch, StageNumber, SyncResult } from "../../types/journey";
import { errorMessage, failureDetails, formatDateTime, goneMessage, inputClass, isNoLongerWaiting, primaryClass, secondaryClass } from "./ui";

export function describeSync(result: SyncResult): string {
  const parts = [`${result.matched} filed`, `${result.unmatched} unmatched`];
  if (result.failed) parts.push(`${result.failed} could not be read`);
  if (result.remaining) parts.push(`${result.remaining} more waiting, check again`);
  return `Mail checked: ${parts.join(", ")}.`;
}

const senderStages: Record<JourneyEmail["senderType"], StageNumber> = { PATIENT: 1, HOSPITAL: 2, INSURER: 3, UNKNOWN: 2 };

const words = (value: string): string => ` ${value.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;

/** A starting choice for the operator, who still has to press Assign. */
function suggestions(email: JourneyEmail, journeys: JourneySummary[]): { journeyId: string; stage: StageNumber } {
  const text = [email.subject, ...email.attachments.map((item) => item.name)].join(" ");
  const named = journeys.filter((journey) => words(text).includes(words(journey.patientName)));
  const patientPapers = email.senderType === "UNKNOWN" && /aadh|identity|insurance|policy|card|(^|[^a-z])id([^a-z]|$)/i.test(text);
  return { journeyId: named.length === 1 ? named[0].journeyId : "", stage: patientPapers ? 1 : senderStages[email.senderType] };
}

interface RowProps {
  email: JourneyEmail;
  journeys: JourneySummary[];
  onDone: (message: string) => void;
  onGone: (emailId: string, message: string) => void;
  onRegister: (draft: EmailDraft) => void;
}

function UnmatchedRow({ email, journeys, onDone, onGone, onRegister }: RowProps) {
  const [reading, setReading] = useState(false);
  // Changes when a reading finishes, to show what it found.
  const [, setChecked] = useState(0);
  const match = patientMatch(email._id);
  const senderPatients = email.senderPatients ?? [];
  const unread = unreadFiles(email._id);
  // The ID number in the documents says who they are about; without it, the sender's address is the guide.
  const targets = match ? [match] : senderPatients;
  const [preview, setPreview] = useState<{ name: string; url: string; type: string } | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  const [chosen, setJourneyId] = useState<string | null>(null);
  const [chosenStage, setStage] = useState<StageNumber | null>(null);
  const suggested = suggestions(email, journeys);
  const journeyId = chosen ?? suggested.journeyId;
  const stage = chosenStage ?? suggested.stage;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const locked = busy || Boolean(email.registering);

  function attach(target: PatientMatch, newEpisode: boolean): Promise<void> {
    return act(
      () => axiosClient.post(`/gmail/unmatched/${email._id}/attach`, { patientId: target.patientId, newEpisode }),
      `Email attached to ${target.fullName}${newEpisode || !target.activeJourneyId ? " on a new claim journey" : ""}. Verify the documents on stage 1.`,
    );
  }

  async function fail(failure: unknown, fallback: string): Promise<void> {
    const { code } = await failureDetails(failure);
    if (isNoLongerWaiting(code)) {
      forgetEmail(email._id);
      onGone(email._id, goneMessage(code));
      return;
    }
    setError(errorMessage(failure, fallback));
  }

  function register(): void {
    setReading(true);
    setError("");
    checkEmail(email)
      .then(({ draft, match: found }) => { if (found) setChecked((value) => value + 1); else onRegister(draft); })
      .catch((failure: unknown) => fail(failure, "The documents could not be read."))
      .finally(() => setReading(false));
  }

  function readAgain(): void {
    setReading(true);
    setError("");
    checkEmail(email)
      .catch((failure: unknown) => fail(failure, "The documents could not be read."))
      .finally(() => { setReading(false); setChecked((value) => value + 1); });
  }

  async function open(index: number): Promise<void> {
    const name = email.attachments[index].name;
    setError("");
    try {
      const { data } = await axiosClient.get<Blob>(`/gmail/unmatched/${email._id}/attachments/${index}`, { responseType: "blob" });
      const view = await previewBlob(data);
      setPreview({ name, url: URL.createObjectURL(view), type: view.type });
    } catch (failure) {
      await fail(failure, `"${name}" could not be opened. Click it to try again.`);
    }
  }

  async function act(request: () => Promise<unknown>, message: string): Promise<void> {
    setBusy(true);
    setError("");
    try {
      await request();
      forgetEmail(email._id);
      onDone(message);
    } catch (failure) {
      await fail(failure, "That did not work. Try again.");
      setBusy(false);
    }
  }

  return (
    <li className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="break-words text-xs font-semibold text-slate-800">{email.subject || "(no subject)"}</p>
      <p className="mt-0.5 break-all text-[11px] text-slate-500">{email.fromAddress} · {formatDateTime(email.sentAt)} · {email.attachments.length} attachment{email.attachments.length === 1 ? "" : "s"}</p>
      <p className="mt-1 line-clamp-2 break-words text-xs text-slate-600">{email.body}</p>
      {email.attachments.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1">
          {email.attachments.map((item, index) => (
            <li key={`${item.name}-${index}`} className="max-w-full">
              {!item.skipped && readableName.test(item.name)
                ? <button type="button" disabled={locked} onClick={() => void open(index)} title={`Review ${item.name}`} className="max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700 underline-offset-2 hover:bg-teal-50 hover:underline">{item.name}</button>
                : <span title={item.name} className="block max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">{item.name}</span>}
            </li>
          ))}
        </ul>
      )}
      {email.attachments.some((item) => item.skipped) && (
        <ul className="mt-1.5 space-y-0.5 text-[11px] text-amber-800">
          {email.attachments.map((item, index) => item.skipped && <li key={`${item.name}-${index}`} className="break-words">{item.name}: {item.skipped}</li>)}
        </ul>
      )}
      {!match && senderPatients.length > 0 && <p className="mt-1.5 text-[11px] text-slate-600">Sent from an address used by {senderPatients.map((item) => item.fullName).join(" and ")}. Check the documents before attaching; someone else may use this address.</p>}
      {targets.some((item) => !item.activeJourneyId) && <p className="mt-1.5 text-[11px] text-slate-600">Their earlier claim is finished, so attaching starts a new claim journey under the same patient.</p>}
      {email.registering && <p role="status" className="mt-1.5 text-[11px] font-medium text-teal-800">Being registered or filed. This takes a moment…</p>}
      {unread.length > 0 && (
        <p role="alert" className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-medium text-amber-800">
          Could not read {unread.join(", ")}.
          <button type="button" disabled={locked || reading} onClick={readAgain} className={secondaryClass}>{reading ? "Reading…" : "Retry reading"}</button>
        </p>
      )}
      {email.holdReason && <p role="note" className="mt-1.5 text-[11px] font-medium text-amber-800">{email.holdReason}</p>}
      {intakeNote(email._id) && <p className="mt-1.5 text-[11px] font-medium text-amber-800">{intakeNote(email._id)}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {targets.map((target) => (
          <span key={target.patientId} className="contents">
            <button type="button" disabled={locked} onClick={() => void attach(target, false)} className={primaryClass}>Attach to Existing Patient ({target.fullName})</button>
            {target.canStartNew && target.activeJourneyId && <button type="button" disabled={locked} onClick={() => void attach(target, true)} className={secondaryClass}>Start New Claim{targets.length > 1 ? ` (${target.fullName})` : ""}</button>}
          </span>
        ))}
        {!match && (email.senderType === "UNKNOWN" || email.senderType === "PATIENT") && (
          <button type="button" disabled={locked || reading} onClick={register} className={secondaryClass}>{reading ? "Reading documents…" : "Register New Patient"}</button>
        )}
        <select aria-label="Patient journey" value={journeyId} onChange={(event) => setJourneyId(event.target.value)} className={`${inputClass} !w-auto max-w-xs !py-1.5 !text-xs`}>
          <option value="">Choose patient</option>
          {journeys.map((journey) => <option key={journey.journeyId} value={journey.journeyId}>{journey.patientName} · {journey.claimNumber}</option>)}
        </select>
        <select aria-label="Stage" value={stage} onChange={(event) => setStage(Number(event.target.value) as StageNumber)} className={`${inputClass} !w-auto !py-1.5 !text-xs`}>
          <option value={1}>Stage 1 · Patient</option>
          <option value={2}>Stage 2 · Hospital</option>
          <option value={3}>Stage 3 · Insurer</option>
        </select>
        <button type="button" disabled={locked || !journeyId} onClick={() => void act(() => axiosClient.post(`/gmail/unmatched/${email._id}/assign`, { journeyId, stage }), "Email filed on the patient's journey.")} className={secondaryClass}>Assign</button>
        <button type="button" disabled={locked} onClick={() => void act(() => axiosClient.delete(`/gmail/unmatched/${email._id}`), "Email dismissed.")} className={secondaryClass}>Dismiss</button>
      </div>
      {error && <p role="alert" className="mt-1.5 text-xs text-rose-700">{error}</p>}
      {preview && createPortal(
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4" onMouseDown={(event) => event.target === event.currentTarget && setPreview(null)}>
          <div role="dialog" aria-modal="true" aria-label={preview.name} className="relative flex max-h-full w-full max-w-5xl justify-center">
            <button type="button" aria-label="Close document preview" onClick={() => setPreview(null)} className="absolute -right-2 -top-2 z-10 rounded-full bg-white p-2 text-slate-700 shadow"><X size={18} /></button>
            {needsFrame(preview.type)
              ? <iframe src={preview.url} title={preview.name} className="h-[85vh] w-full rounded-lg bg-white" />
              : <img src={preview.url} alt={preview.name} className="max-h-[85vh] max-w-full rounded-lg bg-white object-contain" />}
          </div>
        </div>,
        document.body,
      )}
    </li>
  );
}

/** Mailbox sync and the messages that could not be matched to a patient automatically. */
export function MailPanel({ journeys }: { journeys: JourneySummary[] }) {
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [emails, setEmails] = useState<JourneyEmail[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [registering, setRegistering] = useState<{ email: JourneyEmail; draft: EmailDraft } | null>(null);
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    const { data } = await axiosClient.get<GmailStatus>("/gmail/status");
    setStatus(data);
    if (!data.allowed) return;
    const waiting = (await axiosClient.get<JourneyEmail[]>("/gmail/unmatched")).data;
    // A slower, older answer must not bring back an email that has since been filed.
    if (latestLoad.current === request) setEmails(waiting);
  }, []);

  function removeGone(emailId: string, message: string): void {
    setEmails((previous) => previous.filter((item) => item._id !== emailId));
    setRegistering(null);
    setNotice(message);
    window.dispatchEvent(new CustomEvent("claims-updated"));
    void load().catch(() => undefined);
  }

  useEffect(() => {
    load().catch(() => setError("Unable to check the mailbox status."));
    const onMail = () => void load().catch(() => undefined);
    const onPatient = (event: Event) => setNotice(`${(event as CustomEvent<string>).detail} was registered from an email. Check the details and verify the documents.`);
    window.addEventListener("mail-updated", onMail);
    window.addEventListener("patient-from-mail", onPatient);
    return () => {
      window.removeEventListener("mail-updated", onMail);
      window.removeEventListener("patient-from-mail", onPatient);
    };
  }, [load]);

  async function sync(): Promise<void> {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = await axiosClient.post<SyncResult>("/gmail/sync");
      setNotice(describeSync(data));
      window.dispatchEvent(new CustomEvent("claims-updated"));
      await load();
    } catch (failure) {
      setError(errorMessage(failure, "The mailbox could not be checked."));
    } finally {
      setBusy(false);
    }
  }

  if (!status) return error ? <p className="mb-4 text-xs text-rose-700">{error}</p> : null;
  const ready = status.allowed && status.configured;

  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs text-slate-600">
          <Inbox size={15} className="text-teal-700" />
          {ready
            ? `Gmail connected${status.userEmail ? ` (${status.userEmail})` : ""}. ${status.lastSyncedAt ? `Last checked ${formatDateTime(status.lastSyncedAt)}.` : "Not checked yet."}`
            : `${status.reason ?? "Gmail is not available."} Manual upload works on every stage.`}
        </p>
        {ready && <button type="button" disabled={busy} onClick={() => void sync()} className={secondaryClass}><RefreshCw size={13} className={busy ? "animate-spin" : ""} /> Check Mail</button>}
      </div>
      {notice && <p role="status" className="mt-2 text-xs text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
      {emails.length > 0 && (
        <details className="mt-2" open>
          <summary className="cursor-pointer text-xs font-semibold text-amber-800">{emails.length} email{emails.length === 1 ? "" : "s"} waiting for review</summary>
          <p className="mt-1 text-xs text-slate-500">Open an attachment to check it, then attach the email to a patient, register a new one, or dismiss it.</p>
          <ul className="mt-2 max-h-96 space-y-2 overflow-y-auto">
            {emails.map((email) => (
              <UnmatchedRow key={email._id} email={email} journeys={journeys} onGone={removeGone} onRegister={(draft) => setRegistering({ email, draft })} onDone={(message) => { setNotice(message); window.dispatchEvent(new CustomEvent("claims-updated")); void load(); }} />
            ))}
          </ul>
        </details>
      )}
      {registering && (
        <RegisterPatientModal
          fromEmail={{
            id: registering.email._id,
            address: registering.email.fromAddress,
            draft: registering.draft,
            attachments: registering.email.attachments,
            reread: () => draftFor(registering.email),
            onGone: (message) => { forgetEmail(registering.email._id); removeGone(registering.email._id, message); },
          }}
          onClose={() => { setRegistering(null); void load().catch(() => undefined); }}
          onRegistered={(message) => { setNotice(message ?? "Patient registered and the email's documents filed."); void load(); }}
        />
      )}
    </div>
  );
}
