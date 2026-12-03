import { useCallback, useEffect, useState } from "react";
import { Inbox, RefreshCw } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import type { PatientDraft } from "../../lib/ocr/patientDetails";
import { RegisterPatientModal } from "../patients/RegisterPatientModal";
import { checkEmail, clearMatch, intakeNote, patientMatch } from "./mailIntake";
import type { GmailStatus, JourneyEmail, JourneySummary, StageNumber, SyncResult } from "../../types/journey";
import { errorMessage, formatDateTime, inputClass, primaryClass, secondaryClass } from "./ui";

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

function UnmatchedRow({ email, journeys, onDone, onRegister }: { email: JourneyEmail; journeys: JourneySummary[]; onDone: (message: string) => void; onRegister: (draft: PatientDraft) => void }) {
  const [reading, setReading] = useState(false);
  // Changes when the documents turn out to belong to a registered patient, to show the attach buttons.
  const [, setChecked] = useState(0);
  const match = patientMatch(email._id);
  const [chosen, setJourneyId] = useState<string | null>(null);
  const [chosenStage, setStage] = useState<StageNumber | null>(null);
  const suggested = suggestions(email, journeys);
  const journeyId = chosen ?? suggested.journeyId;
  const stage = chosenStage ?? suggested.stage;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function attach(newEpisode: boolean): Promise<void> {
    if (!match) return Promise.resolve();
    return act(async () => {
      const { data } = await axiosClient.post<{ newEpisode: boolean }>(`/gmail/unmatched/${email._id}/attach`, { patientId: match.patientId, newEpisode });
      clearMatch(email._id);
      return data;
    }, `Documents attached to ${match.fullName}${newEpisode || !match.activeJourneyId ? " on a new claim journey" : ""}. Verify them on stage 1.`);
  }

  async function act(request: () => Promise<unknown>, message: string): Promise<void> {
    setBusy(true);
    setError("");
    try {
      await request();
      onDone(message);
    } catch (failure) {
      setError(errorMessage(failure, "That did not work. Try again."));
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
          {email.attachments.map((item, index) => <li key={`${item.name}-${index}`} className="max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700" title={item.name}>{item.name}</li>)}
        </ul>
      )}
      {match && !match.activeJourneyId && <p className="mt-1.5 text-[11px] text-slate-600">Their earlier claim is finished, so attaching starts a new claim journey under the same patient.</p>}
      {intakeNote(email._id) && <p className="mt-1.5 text-[11px] font-medium text-amber-800">{intakeNote(email._id)}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {match ? (
          <>
            <button type="button" disabled={busy} onClick={() => void attach(false)} className={primaryClass}>Attach to Existing Patient ({match.fullName})</button>
            {match.canStartNew && match.activeJourneyId && <button type="button" disabled={busy} onClick={() => void attach(true)} className={secondaryClass}>Start New Claim</button>}
          </>
        ) : email.senderType === "UNKNOWN" && (
          <button type="button" disabled={busy || reading} onClick={() => {
            setReading(true);
            setError("");
            checkEmail(email)
              .then(({ draft, match: found }) => { if (found) setChecked((value) => value + 1); else onRegister(draft); })
              .catch(() => setError("The documents could not be read."))
              .finally(() => setReading(false));
          }} className={secondaryClass}>{reading ? "Reading documents…" : "Register New Patient"}</button>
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
        <button type="button" disabled={busy || !journeyId} onClick={() => void act(() => axiosClient.post(`/gmail/unmatched/${email._id}/assign`, { journeyId, stage }), "Email filed on the patient's journey.")} className={secondaryClass}>Assign</button>
        <button type="button" disabled={busy} onClick={() => void act(() => axiosClient.delete(`/gmail/unmatched/${email._id}`), "Email dismissed.")} className={secondaryClass}>Dismiss</button>
      </div>
      {error && <p role="alert" className="mt-1.5 text-xs text-rose-700">{error}</p>}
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
  const [registering, setRegistering] = useState<{ email: JourneyEmail; draft: PatientDraft } | null>(null);

  const load = useCallback(async () => {
    const { data } = await axiosClient.get<GmailStatus>("/gmail/status");
    setStatus(data);
    if (data.allowed) setEmails((await axiosClient.get<JourneyEmail[]>("/gmail/unmatched")).data);
  }, []);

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
          <summary className="cursor-pointer text-xs font-semibold text-amber-800">{emails.length} email{emails.length === 1 ? "" : "s"} not matched to a patient</summary>
          <p className="mt-1 text-xs text-slate-500">Assign an email to an existing patient, or use Register New Patient to create one from its documents.</p>
          <ul className="mt-2 max-h-96 space-y-2 overflow-y-auto">
            {emails.map((email) => (
              <UnmatchedRow key={email._id} email={email} journeys={journeys} onRegister={(draft) => setRegistering({ email, draft })} onDone={(message) => { setNotice(message); window.dispatchEvent(new CustomEvent("claims-updated")); void load(); }} />
            ))}
          </ul>
        </details>
      )}
      {registering && (
        <RegisterPatientModal
          fromEmail={{ id: registering.email._id, address: registering.email.fromAddress, draft: registering.draft, attachments: registering.email.attachments }}
          onClose={() => setRegistering(null)}
          onRegistered={() => { setNotice("Patient registered and the email's documents filed."); void load(); }}
        />
      )}
    </div>
  );
}
