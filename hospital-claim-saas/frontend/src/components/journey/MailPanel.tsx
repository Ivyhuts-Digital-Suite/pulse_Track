import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Image as ImageIcon, Inbox, RefreshCw } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import { readableName } from "../../lib/files";
import { DocumentPreview } from "./LazyDocumentPreview";
import { RegisterPatientModal } from "../patients/RegisterPatientModal";
import { checkEmail, draftFor, forgetEmail, intakeNote, patientMatch, unreadFiles, type EmailDraft } from "./mailIntake";
import type { GmailStatus, JourneyEmail, JourneySummary, PatientMatch, StageNumber, SyncResult } from "../../types/journey";
import { accentClass, errorMessage, failureDetails, formatDateTime, ghostClass, goneMessage, inputClass, isNoLongerWaiting, primaryClass, secondaryClass } from "./ui";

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
  // An email a patient was registered from belongs to them alone: it is never offered as a match for them.
  const registeredAs = email.registeredAs;
  const match = registeredAs ? undefined : patientMatch(email._id);
  const senderPatients = registeredAs ? [] : email.senderPatients ?? [];
  const unread = unreadFiles(email._id);
  // The ID number in the documents says who they are about; without it, the sender's address is the guide.
  const targets = match ? [match] : senderPatients;
  const [openKey, setOpenKey] = useState<string | null>(null);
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

  /**
   * The attachments that can be looked at, for stepping through. Images under 4 KB are signature logos that the
   * server will not serve, so stepping passes over them.
   */
  const previews = email.attachments.flatMap((item, index) => item.skipped || !readableName.test(item.name)
    || (item.mimeType.startsWith("image/") && item.size < 4096 && openKey !== String(index)) ? [] : [{
    key: String(index),
    name: item.name,
    mimeType: item.mimeType,
    label: "Email attachment",
    url: `/gmail/unmatched/${email._id}/attachments/${index}`,
  }]);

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
    <li className="rounded-lg border border-line border-l-[3px] border-l-gold bg-gold/[0.04] p-3 transition-colors hover:border-gold/35 hover:border-l-gold">
      <p className="break-words text-xs font-semibold text-ink">{email.subject || "(no subject)"}</p>
      <p className="mt-0.5 break-all text-[11px] text-muted">{email.fromAddress} · {formatDateTime(email.sentAt)} · {email.attachments.length} attachment{email.attachments.length === 1 ? "" : "s"}</p>
      <p className="mt-1 line-clamp-2 break-words text-xs text-muted">{email.body}</p>
      {email.attachments.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1">
          {email.attachments.map((item, index) => (
            <li key={`${item.name}-${index}`} className="max-w-full">
              {!item.skipped && readableName.test(item.name)
                ? <button type="button" disabled={locked} onClick={() => { setError(""); setOpenKey(String(index)); }} title={`Review ${item.name}`} className="inline-flex max-w-full items-center gap-1 rounded-full border border-line-strong bg-surface-2 px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-gold/35 hover:bg-surface-3 hover:text-ink">{item.mimeType.startsWith("image/") ? <ImageIcon size={11} className="shrink-0" aria-hidden="true" /> : <FileText size={11} className="shrink-0" aria-hidden="true" />}<span className="truncate">{item.name}</span></button>
                : <span title={item.name} className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] text-muted-dim">{item.mimeType.startsWith("image/") ? <ImageIcon size={11} className="shrink-0" aria-hidden="true" /> : <FileText size={11} className="shrink-0" aria-hidden="true" />}<span className="truncate">{item.name}</span></span>}
            </li>
          ))}
        </ul>
      )}
      {email.attachments.some((item) => item.skipped) && (
        <ul className="mt-1.5 space-y-0.5 text-[11px] text-amber-800">
          {email.attachments.map((item, index) => item.skipped && <li key={`${item.name}-${index}`} className="break-words">{item.name}: {item.skipped}</li>)}
        </ul>
      )}
      {!match && senderPatients.length > 0 && <p className="mt-1.5 text-[11px] text-muted">Sent from an address used by {senderPatients.map((item) => item.fullName).join(" and ")}. Check the documents before attaching; someone else may use this address.</p>}
      {targets.some((item) => !item.activeJourneyId) && <p className="mt-1.5 text-[11px] text-muted">Their earlier claim is finished, so attaching starts a new claim journey under the same patient.</p>}
      {email.registering && <p role="status" className="mt-1.5 text-[11px] font-medium text-ink">Being registered or filed. This takes a moment…</p>}
      {unread.length > 0 && (
        <p role="alert" className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-medium text-amber-800">
          Could not read {unread.join(", ")}.
          <button type="button" disabled={locked || reading} onClick={readAgain} className={secondaryClass}>{reading ? "Reading…" : "Retry reading"}</button>
        </p>
      )}
      {email.holdReason && <p role="note" className="mt-1.5 text-[11px] font-medium text-amber-800">{email.holdReason}</p>}
      {registeredAs && <p role="note" className="mt-1.5 text-[11px] font-medium text-amber-800">{registeredAs.fullName} was registered from this email, but its documents are not on their journey yet. The next mail check files them, or file them now.</p>}
      {!registeredAs && intakeNote(email._id) && <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-amber-800">{intakeNote(email._id)?.startsWith("Reading") && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-gold" aria-hidden="true" />}{intakeNote(email._id)}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {registeredAs && <button type="button" disabled={locked} onClick={() => void act(() => axiosClient.post(`/gmail/unmatched/${email._id}/assign`, { journeyId: registeredAs.journeyId, stage: 1 }), `Documents filed on stage 1 for ${registeredAs.fullName}.`)} className={primaryClass}>File Documents on {registeredAs.fullName}</button>}
        {targets.map((target) => (
          <span key={target.patientId} className="contents">
            <button type="button" disabled={locked} onClick={() => void attach(target, false)} className={primaryClass}>Attach to Existing Patient ({target.fullName})</button>
            {target.canStartNew && target.activeJourneyId && <button type="button" disabled={locked} onClick={() => void attach(target, true)} className={secondaryClass}>Start New Claim{targets.length > 1 ? ` (${target.fullName})` : ""}</button>}
          </span>
        ))}
        {!match && !registeredAs && (email.senderType === "UNKNOWN" || email.senderType === "PATIENT") && (
          <button type="button" disabled={locked || reading} onClick={register} className={accentClass}>{reading ? "Reading documents…" : "Register New Patient"}</button>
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
        <button type="button" disabled={locked} onClick={() => void act(() => axiosClient.delete(`/gmail/unmatched/${email._id}`), "Email dismissed.")} className={ghostClass}>Dismiss</button>
      </div>
      {error && <p role="alert" className="mt-1.5 text-xs text-rose-700">{error}</p>}
      {openKey !== null && <DocumentPreview items={previews} startKey={openKey} onClose={() => setOpenKey(null)} onFailure={(failure, item) => {
        setOpenKey(null);
        void fail(failure, `"${item.name}" could not be opened. Click it to try again.`);
      }} />}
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
    window.dispatchEvent(new CustomEvent("mailbox-count"));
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
      // The Mailbox badge in the sidebar counts what this check brought in.
      window.dispatchEvent(new CustomEvent("mailbox-count"));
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
    <div className="mb-4 rounded-xl border border-line bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs text-muted">
          <Inbox size={15} className="text-ink" />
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
          <p className="mt-1 text-xs text-muted">Open an attachment to check it, then attach the email to a patient, register a new one, or dismiss it.</p>
          <ul className="mt-2 max-h-96 space-y-2 overflow-y-auto">
            {emails.map((email) => (
              <UnmatchedRow key={email._id} email={email} journeys={journeys} onGone={removeGone} onRegister={(draft) => setRegistering({ email, draft })} onDone={(message) => { setEmails((previous) => previous.filter((item) => item._id !== email._id)); setNotice(message); window.dispatchEvent(new CustomEvent("claims-updated")); void load(); }} />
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
            // Only this email leaves the queue; others from the same sender stay for review.
            onFiled: () => { forgetEmail(registering.email._id); setEmails((previous) => previous.filter((item) => item._id !== registering.email._id)); },
          }}
          onClose={() => { setRegistering(null); void load().catch(() => undefined); }}
          onRegistered={(message) => { setNotice(message ?? "Patient registered and the email's documents filed."); void load(); }}
        />
      )}
    </div>
  );
}
