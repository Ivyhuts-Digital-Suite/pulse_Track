import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Paperclip } from "lucide-react";
import { decisionLabels, type JourneyEmail, type StageNumber } from "../../types/journey";
import { formatDateTime } from "./ui";

const senderLabels = { PATIENT: "Patient", HOSPITAL: "Hospital", INSURER: "Insurance Company", UNKNOWN: "Unknown sender" };

const senderClasses = {
  PATIENT: "bg-violet-50 text-violet-800",
  HOSPITAL: "bg-sky-50 text-sky-800",
  INSURER: "bg-amber-50 text-amber-800",
  UNKNOWN: "bg-slate-100 text-slate-600",
};

/** The patient's own mail history. Stage 3 starts with all of it, other stages with their own messages. */
export function EmailThread({ emails, stage, hiddenCount }: { emails: JourneyEmail[]; stage: StageNumber; hiddenCount: number }) {
  const [everything, setEverything] = useState(stage === 3);
  const shown = everything ? emails : emails.filter((email) => email.stage === stage);

  return (
    <section className="rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-slate-800">Email thread ({shown.length})</h4>
        {emails.length > 0 && (
          <label className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <input type="checkbox" checked={everything} onChange={(event) => setEverything(event.target.checked)} className="accent-teal-700" />
            Show this patient's complete thread
          </label>
        )}
      </div>
      {hiddenCount > 0 ? (
        <p className="mt-2 text-xs text-slate-500">{hiddenCount} email{hiddenCount === 1 ? " is" : "s are"} hidden: your account does not have Gmail access.</p>
      ) : shown.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">No emails {everything ? "for this patient" : "on this stage"} yet.</p>
      ) : (
        <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">
          {shown.map((email) => (
            <li key={email._id}>
              <details className="rounded-lg bg-slate-50 px-2.5 py-2">
                <summary className="cursor-pointer list-none">
                  <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {email.direction === "OUTBOUND" ? <ArrowUpRight size={13} className="text-teal-700" /> : <ArrowDownLeft size={13} className="text-slate-500" />}
                    <span className={`rounded-full px-2 py-0.5 font-medium ${senderClasses[email.senderType]}`}>
                      {email.direction === "OUTBOUND" ? `To ${senderLabels[email.senderType]}` : `From ${senderLabels[email.senderType]}`}
                    </span>
                    {email.suggestion && <span className="rounded-full bg-white px-2 py-0.5 font-medium text-slate-700 ring-1 ring-slate-200">Reads as: {decisionLabels[email.suggestion]}</span>}
                    <span className="text-slate-400">{formatDateTime(email.sentAt)}</span>
                  </span>
                  <span className="mt-1 block break-words text-xs font-medium text-slate-800">{email.subject || "(no subject)"}</span>
                </summary>
                <p className="mt-1.5 break-all text-[11px] text-slate-500">{email.direction === "OUTBOUND" ? email.toAddress : email.fromAddress}</p>
                <p className="mt-1.5 whitespace-pre-wrap break-words text-xs text-slate-700">{email.body || "(empty message)"}</p>
                {email.attachments.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {email.attachments.map((attachment, index) => (
                      <li key={`${attachment.name}-${index}`} className="flex items-start gap-1.5 break-all text-[11px] text-slate-600">
                        <Paperclip size={12} className="mt-0.5 shrink-0" />
                        <span>{attachment.name}{attachment.skipped ? <span className="text-amber-700"> — {attachment.skipped}</span> : null}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
