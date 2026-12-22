/** The hospital mail the app has stored, to read only. Checking mail uses the same sync as Overview. */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Paperclip, RefreshCw, X } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { axiosClient } from "../api/axiosClient";
import { DocumentPreview } from "../components/journey/LazyDocumentPreview";
import type { PreviewItem } from "../components/journey/previewItems";
import { describeSync } from "../components/journey/MailPanel";
import { errorMessage, formatDateTime, secondaryClass } from "../components/journey/ui";
import { useAuth } from "../context/AuthContext";
import { canUseMailbox } from "../data/roles";
import { readableName } from "../lib/files";
import { fileKindLabels, stageShortTitles, type FileKind, type GmailStatus, type JourneyEmail, type SyncResult } from "../types/journey";

type Direction = "INBOUND" | "OUTBOUND";

interface MailboxAttachment {
  name: string;
  mimeType: string;
  size: number;
  skipped?: string;
  /** The journey document that holds this attachment, when there is one. */
  fileId: string | null;
  kind: FileKind | null;
  driveLink: string | null;
  locked: boolean;
}

interface MailboxEmail extends Omit<JourneyEmail, "attachments"> {
  journeyId?: string;
  attachments: MailboxAttachment[];
  status: "MATCHED" | "WAITING" | "REVIEWED" | "DISMISSED" | "SENT";
  claimId: string | null;
  claimNumber: string | null;
  patientName: string | null;
  /** Stored since this person last looked at this tab. */
  unseen?: boolean;
}

interface Unseen {
  count: number;
  received: number;
  sent: number;
}

const statuses = {
  MATCHED: { label: "Received · Matched", className: "bg-emerald-50 text-emerald-800" },
  WAITING: { label: "Received · Waiting for review", className: "bg-amber-50 text-amber-800" },
  REVIEWED: { label: "Received · Reviewed", className: "bg-surface-3 text-ink" },
  DISMISSED: { label: "Received · Dismissed", className: "bg-surface-3 text-muted" },
  SENT: { label: "Sent", className: "bg-sky-50 text-sky-800" },
};

/** Who the other side of an email is, for mail the app could tell. */
const parties: Record<JourneyEmail["senderType"], string> = { PATIENT: "Patient", HOSPITAL: "Hospital", INSURER: "Insurer / TPA", UNKNOWN: "" };

const addressOf = (email: MailboxEmail): string => email.direction === "OUTBOUND" ? email.toAddress : email.fromAddress;

/** The attachments of one email that can be opened, in the order they were sent. */
function previewItems(email: MailboxEmail): PreviewItem[] {
  return email.attachments.flatMap((attachment, index) => attachment.skipped || !readableName.test(attachment.name) ? [] : [{
    key: String(index),
    name: attachment.name,
    mimeType: attachment.mimeType,
    label: attachment.kind ? fileKindLabels[attachment.kind] : "Email attachment",
    url: attachment.fileId ? `/journeys/${email.journeyId}/files/${attachment.fileId}?inline=true` : `/gmail/mailbox/${email._id}/attachments/${index}`,
    driveLink: attachment.driveLink,
    blocked: attachment.locked ? "Your account cannot open documents stored in Google Drive." : undefined,
  }]);
}

function Linked({ email }: { email: MailboxEmail }) {
  if (!email.journeyId) return <span className="text-muted-dim">Not matched</span>;
  return (
    <>
      <span className="block font-medium text-ink">{email.patientName ?? "Unknown patient"}</span>
      {email.claimId
        ? <Link to={`/claims/${email.claimId}`} onClick={(event) => event.stopPropagation()} className="font-medium text-ink underline">{email.claimNumber} · Open Claim</Link>
        : <span className="text-muted">Awaiting claim</span>}
    </>
  );
}

function EmailDrawer({ email, onClose }: { email: MailboxEmail; onClose: () => void }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const items = previewItems(email);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && openKey === null && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, openKey]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-backdrop/75" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-label="Email" className="flex h-full w-full max-w-xl flex-col bg-surface shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statuses[email.status].className}`}>{statuses[email.status].label}</span>
            <h2 className="mt-2 break-words text-sm font-semibold text-ink">{email.subject || "(no subject)"}</h2>
            <dl className="mt-1 space-y-0.5 text-xs text-muted">
              <div className="break-all"><dt className="inline">From: </dt><dd className="inline">{email.fromAddress}</dd></div>
              <div className="break-all"><dt className="inline">To: </dt><dd className="inline">{email.toAddress}</dd></div>
              <div>{formatDateTime(email.sentAt)}</div>
            </dl>
          </div>
          <button type="button" aria-label="Close email" autoFocus onClick={onClose} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-dim hover:bg-surface-3 hover:text-muted"><X size={18} /></button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="text-xs"><Linked email={email} /></div>
          <p className="whitespace-pre-wrap break-words text-sm text-ink">{email.body || "(empty message)"}</p>
          {email.attachments.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-ink">Attachments ({email.attachments.length})</h3>
              <ul className="mt-2 space-y-1.5">
                {email.attachments.map((attachment, index) => (
                  <li key={`${attachment.name}-${index}`} className="flex items-start gap-2 text-xs">
                    <Paperclip size={13} className="mt-0.5 shrink-0 text-muted-dim" />
                    {items.some((item) => item.key === String(index))
                      ? <button type="button" onClick={() => setOpenKey(String(index))} className="break-all text-left font-medium text-ink underline">{attachment.name}</button>
                      : <span className="break-all text-muted">{attachment.name}<span className="text-amber-700"> — {attachment.skipped ?? "cannot be previewed here"}</span></span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>
      {openKey !== null && <DocumentPreview items={items} startKey={openKey} onClose={() => setOpenKey(null)} />}
    </div>
  );
}

function Mailbox({ clinical }: { clinical: boolean }) {
  const [direction, setDirection] = useState<Direction>("INBOUND");
  const [list, setList] = useState<{ direction: Direction; emails: MailboxEmail[] } | null>(null);
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [selected, setSelected] = useState<MailboxEmail | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [unseen, setUnseen] = useState<Unseen | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    const { data: gmail } = await axiosClient.get<GmailStatus>("/gmail/status");
    setStatus(gmail);
    if (!gmail.allowed) return;
    const { data } = await axiosClient.get<MailboxEmail[]>("/gmail/mailbox", { params: { direction } });
    // A slower answer for the other tab must not replace this one.
    if (latest.current !== request) return;
    // The rows keep their new mark while this tab is open; the tab itself counts as seen at once.
    setList({ direction, emails: data });
    const { data: left } = await axiosClient.post<Unseen>("/gmail/mailbox/seen", { direction });
    if (latest.current === request) setUnseen(left);
    window.dispatchEvent(new CustomEvent("mailbox-seen", { detail: left }));
  }, [direction]);

  useEffect(() => {
    setError("");
    const run = () => void load().catch((failure: unknown) => setError(errorMessage(failure, "The mailbox could not be loaded.")));
    run();
    window.addEventListener("mail-updated", run);
    return () => window.removeEventListener("mail-updated", run);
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
      window.dispatchEvent(new CustomEvent("mailbox-count"));
    } catch (failure) {
      setError(errorMessage(failure, "The mailbox could not be checked."));
    } finally {
      setBusy(false);
    }
  }

  /** Opens an email. Opening one that waits for review marks it reviewed, for everyone. */
  function open(email: MailboxEmail): void {
    if (email.status !== "WAITING") {
      setSelected(email);
      return;
    }
    const reviewed: MailboxEmail = { ...email, status: "REVIEWED", unseen: false };
    setSelected(reviewed);
    setList((previous) => previous && { ...previous, emails: previous.emails.map((item) => item._id === email._id ? reviewed : item) });
    void axiosClient.post(`/gmail/mailbox/${email._id}/reviewed`)
      .then(() => window.dispatchEvent(new CustomEvent("mailbox-count")))
      .catch(() => undefined);
  }

  const ready = status?.allowed && status.configured;
  const emails = list?.direction === direction ? list.emails : null;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-ink">Mailbox</h1>
          <p className="mt-1 text-sm text-muted">
            {clinical ? "Hospital records mail and medical queries from insurers." : "Hospital mail this app has read or sent."} Read only.
            {status?.lastSyncedAt ? ` Last checked ${formatDateTime(status.lastSyncedAt)}.` : ""}
          </p>
        </div>
        <button type="button" disabled={busy || !ready} onClick={() => void sync()} className={secondaryClass}><RefreshCw size={13} className={busy ? "animate-spin" : ""} /> Check / Sync Emails</button>
      </div>
      {status && !ready && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{status.reason ?? "Gmail is not available."}</p>}
      {notice && <p role="status" className="mb-3 text-xs text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="mb-3 text-xs text-rose-700">{error}</p>}
      <div role="tablist" aria-label="Mail direction" className="mb-4 flex gap-2 border-b border-line">
        {([["INBOUND", "Received", ArrowDownLeft, unseen?.received], ["OUTBOUND", "Sent", ArrowUpRight, unseen?.sent]] as const).map(([value, label, Icon, fresh]) => (
          <button key={value} type="button" role="tab" aria-selected={direction === value} onClick={() => setDirection(value)} className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium ${direction === value ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            <Icon size={15} />{label}
            {fresh ? <span aria-label={`${fresh} new`} className="rounded-full bg-gold px-1.5 text-[10px] font-bold leading-4 text-on-gold">{fresh > 99 ? "99+" : fresh}</span> : null}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-surface-2 text-xs uppercase text-muted">
            <tr><th className="px-4 py-3">Status</th><th className="px-4 py-3">{direction === "INBOUND" ? "From" : "To"}</th><th className="px-4 py-3">Subject</th><th className="px-4 py-3">Patient / Claim</th><th className="px-4 py-3">Stage</th><th className="px-4 py-3">Files</th><th className="px-4 py-3">Time</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {emails?.map((email) => (
              <tr key={email._id} onClick={() => open(email)} data-unseen={email.unseen ? "true" : undefined} className={`cursor-pointer align-top ${email.unseen ? "bg-surface-2 hover:bg-surface-3" : "hover:bg-surface-2"}`}>
                <td className="px-4 py-3">
                  <span className="flex items-center gap-1.5">
                    {email.unseen && <span role="img" aria-label="New" title="New since you last looked" className="h-2 w-2 shrink-0 rounded-full bg-gold" />}
                    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${statuses[email.status].className}`}>{statuses[email.status].label}</span>
                  </span>
                </td>
                <td className={`max-w-[14rem] break-all px-4 py-3 text-xs ${email.unseen ? "font-semibold text-ink" : "text-muted"}`}>{addressOf(email)}{parties[email.senderType] && <span className="mt-0.5 block text-[11px] font-normal text-muted-dim">{parties[email.senderType]}</span>}</td>
                <td className="max-w-xs px-4 py-3"><button type="button" className={`break-words text-left text-xs text-ink underline-offset-2 hover:underline ${email.unseen ? "font-bold" : "font-medium"}`}>{email.subject || "(no subject)"}</button></td>
                <td className="px-4 py-3 text-xs"><Linked email={email} /></td>
                <td className="whitespace-nowrap px-4 py-3 text-xs text-muted">{email.stage ? `${email.stage} · ${stageShortTitles[email.stage]}` : "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 text-xs text-muted">{email.attachments.length > 0 ? <span className="inline-flex items-center gap-1"><Paperclip size={12} />{email.attachments.length}</span> : "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 text-xs text-muted">{formatDateTime(email.sentAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!emails && !error && (!status || status.allowed) && <p className="p-6 text-center text-sm text-muted">Loading mail…</p>}
        {emails?.length === 0 && <p className="p-6 text-center text-sm text-muted">No {direction === "INBOUND" ? "received" : "sent"} emails yet.</p>}
      </div>
      {selected && <EmailDrawer email={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

export function MailboxPage() {
  const { user } = useAuth();
  return canUseMailbox(user?.role) ? <Mailbox clinical={user?.role === "CLINICAL"} /> : <Navigate to="/" replace />;
}
