import { useCallback, useEffect, useState } from "react";
import { Inbox, RefreshCw } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import type { GmailStatus, JourneyEmail, JourneySummary, StageNumber, SyncResult } from "../../types/journey";
import { errorMessage, formatDateTime, inputClass, secondaryClass } from "./ui";

export function describeSync(result: SyncResult): string {
  const parts = [`${result.matched} filed`, `${result.unmatched} unmatched`];
  if (result.failed) parts.push(`${result.failed} could not be read`);
  if (result.remaining) parts.push(`${result.remaining} more waiting, check again`);
  return `Mail checked: ${parts.join(", ")}.`;
}

const senderStages: Record<JourneyEmail["senderType"], StageNumber> = { PATIENT: 1, HOSPITAL: 2, INSURER: 3, UNKNOWN: 2 };

function UnmatchedRow({ email, journeys, onDone }: { email: JourneyEmail; journeys: JourneySummary[]; onDone: (message: string) => void }) {
  const [journeyId, setJourneyId] = useState("");
  const [stage, setStage] = useState<StageNumber>(senderStages[email.senderType]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
      <div className="mt-2 flex flex-wrap items-center gap-2">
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

  const load = useCallback(async () => {
    const { data } = await axiosClient.get<GmailStatus>("/gmail/status");
    setStatus(data);
    if (data.allowed) setEmails((await axiosClient.get<JourneyEmail[]>("/gmail/unmatched")).data);
  }, []);

  useEffect(() => {
    load().catch(() => setError("Unable to check the mailbox status."));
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
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-semibold text-amber-800">{emails.length} email{emails.length === 1 ? "" : "s"} not matched to a patient</summary>
          <ul className="mt-2 space-y-2">
            {emails.map((email) => (
              <UnmatchedRow key={email._id} email={email} journeys={journeys} onDone={(message) => { setNotice(message); window.dispatchEvent(new CustomEvent("claims-updated")); void load(); }} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
