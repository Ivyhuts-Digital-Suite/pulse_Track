import { useEffect, useState } from "react";
import { CheckCircle2, MailCheck, X } from "lucide-react";
import { emailsSentEvent, type SentEmail } from "../../api/axiosClient";
import { successToastEvent } from "../../lib/toast";

const recipients: Record<SentEmail["recipient"], string> = { HOSPITAL: "Hospital Records", INSURER: "Insurer / TPA", PATIENT: "Patient", UNKNOWN: "recipient" };
const visibleFor = 7000;

/** An email the app sent, or a step that succeeded. */
type Toast = { id: number } & ({ email: SentEmail } | { message: string });

let nextId = 0;

function Card({ toast, onClose }: { toast: Toast; onClose: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onClose(toast.id), visibleFor);
    return () => window.clearTimeout(timer);
  }, [onClose, toast.id]);
  return (
    <li role="status" className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-surface p-3 shadow-lg">
      {"email" in toast ? <MailCheck size={18} className="mt-0.5 shrink-0 text-emerald-700" /> : <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-700" />}
      <p className="min-w-0 flex-1 break-words text-xs text-ink">
        {"email" in toast
          ? <><span className="font-semibold">Email sent to {recipients[toast.email.recipient]}</span> ({toast.email.to}) for {toast.email.purpose}</>
          : <span className="font-semibold">{toast.message}</span>}
      </p>
      <button type="button" aria-label="Dismiss confirmation" onClick={() => onClose(toast.id)} className="-mr-1 -mt-1 shrink-0 rounded-full p-1 text-muted-dim hover:bg-surface-3 hover:text-muted"><X size={14} /></button>
    </li>
  );
}

const dismiss = (list: Toast[], id: number) => list.filter((item) => item.id !== id);

/** Confirms each email the app has just sent, and each step that succeeded, above any pop-up. */
export function EmailToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [close] = useState(() => (id: number) => setToasts((list) => dismiss(list, id)));
  useEffect(() => {
    const onSent = (event: Event) => setToasts((list) => [...list, ...(event as CustomEvent<SentEmail[]>).detail.map((email) => ({ email, id: (nextId += 1) }))].slice(-4));
    const onSuccess = (event: Event) => setToasts((list) => [...list, { message: (event as CustomEvent<string>).detail, id: (nextId += 1) }].slice(-4));
    window.addEventListener(emailsSentEvent, onSent);
    window.addEventListener(successToastEvent, onSuccess);
    return () => {
      window.removeEventListener(emailsSentEvent, onSent);
      window.removeEventListener(successToastEvent, onSuccess);
    };
  }, []);
  if (toasts.length === 0) return null;
  return (
    <ul aria-label="Confirmations" className="pointer-events-none fixed inset-x-3 bottom-3 z-[70] flex flex-col gap-2 sm:left-auto sm:right-4 sm:w-96">
      {toasts.map((toast) => <Card key={toast.id} toast={toast} onClose={close} />)}
    </ul>
  );
}
