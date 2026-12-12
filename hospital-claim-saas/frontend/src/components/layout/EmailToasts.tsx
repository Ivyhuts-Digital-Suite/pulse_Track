import { useEffect, useState } from "react";
import { MailCheck, X } from "lucide-react";
import { emailsSentEvent, type SentEmail } from "../../api/axiosClient";

const recipients: Record<SentEmail["recipient"], string> = { HOSPITAL: "Hospital Records", INSURER: "Insurer / TPA", PATIENT: "Patient", UNKNOWN: "recipient" };
const visibleFor = 7000;

interface Toast extends SentEmail {
  id: number;
}

let nextId = 0;

function Card({ toast, onClose }: { toast: Toast; onClose: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onClose(toast.id), visibleFor);
    return () => window.clearTimeout(timer);
  }, [onClose, toast.id]);
  return (
    <li role="status" className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-white p-3 shadow-lg">
      <MailCheck size={18} className="mt-0.5 shrink-0 text-emerald-700" />
      <p className="min-w-0 flex-1 break-words text-xs text-slate-800">
        <span className="font-semibold">Email sent to {recipients[toast.recipient]}</span> ({toast.to}) for {toast.purpose}
      </p>
      <button type="button" aria-label="Dismiss email confirmation" onClick={() => onClose(toast.id)} className="-mr-1 -mt-1 shrink-0 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={14} /></button>
    </li>
  );
}

const dismiss = (list: Toast[], id: number) => list.filter((item) => item.id !== id);

/** Confirms each email the app has just sent, at the bottom of the screen and above any pop-up. */
export function EmailToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [close] = useState(() => (id: number) => setToasts((list) => dismiss(list, id)));
  useEffect(() => {
    const onSent = (event: Event) => setToasts((list) => [...list, ...(event as CustomEvent<SentEmail[]>).detail.map((email) => ({ ...email, id: (nextId += 1) }))].slice(-4));
    window.addEventListener(emailsSentEvent, onSent);
    return () => window.removeEventListener(emailsSentEvent, onSent);
  }, []);
  if (toasts.length === 0) return null;
  return (
    <ul aria-label="Emails sent" className="pointer-events-none fixed inset-x-3 bottom-3 z-[70] flex flex-col gap-2 sm:left-auto sm:right-4 sm:w-96">
      {toasts.map((toast) => <Card key={toast.id} toast={toast} onClose={close} />)}
    </ul>
  );
}
