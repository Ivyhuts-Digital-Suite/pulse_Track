import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Mail, Plus, Trash2 } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import { useAuth } from "../../context/AuthContext";
import type { EmailContact, GmailStatus, SyncResult } from "../../types/journey";
import { describeSync } from "./MailPanel";
import { errorMessage, formatDateTime, inputClass, primaryClass, secondaryClass } from "./ui";

export function GmailSettings() {
  const { user } = useAuth();
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [contacts, setContacts] = useState<EmailContact[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [statusResponse, contactsResponse] = await Promise.all([
      axiosClient.get<GmailStatus>("/gmail/status"),
      axiosClient.get<EmailContact[]>("/gmail/contacts"),
    ]);
    setStatus(statusResponse.data);
    setContacts(contactsResponse.data);
    setDirty(false);
  }, []);

  useEffect(() => {
    load().catch(() => setError("Unable to load the email settings."));
  }, [load]);

  async function run(work: () => Promise<string>, fallback: string): Promise<void> {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setNotice(await work());
    } catch (failure) {
      setError(errorMessage(failure, fallback));
    } finally {
      setBusy(false);
    }
  }

  const canEdit = user?.role === "ADMIN" && status?.allowed === true;
  const ready = status?.allowed === true && status.configured;

  function update(index: number, changes: Partial<EmailContact>): void {
    setContacts((previous) => previous.map((item, position) => position === index ? { ...item, ...changes } : item));
    setDirty(true);
  }

  function save(event: FormEvent): void {
    event.preventDefault();
    void run(async () => {
      const { data } = await axiosClient.put<EmailContact[]>("/gmail/contacts", {
        contacts: contacts.map(({ kind, name, email }) => ({ kind, name: name.trim(), email: email.trim() })),
      });
      setContacts(data);
      setDirty(false);
      return "Email addresses saved.";
    }, "The addresses could not be saved.");
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
      <div className="flex items-center gap-3"><Mail className="text-teal-700" /><div><h2 className="font-semibold">Gmail integration</h2><p className="text-sm text-slate-500">The hospital mailbox used for hospital requests, insurer claims and patient notices.</p></div></div>

      {status && (
        <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          <p>{ready ? `Connected${status.userEmail ? ` as ${status.userEmail}` : ""}.` : status.reason}</p>
          {ready && <p className="mt-1 text-xs text-slate-500">Last checked: {formatDateTime(status.lastSyncedAt ?? undefined)} · Push notifications: {status.pushConfigured ? `configured, watch expires ${formatDateTime(status.watchExpiresAt ?? undefined)}` : "not configured"}</p>}
          {!status.configured && status.allowed && <p className="mt-1 text-xs text-slate-500">Fill in the GMAIL_ values in the backend environment. Until then every stage works with manual upload.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {status.canConnect && <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => {
              const { data } = await axiosClient.get<{ url: string }>("/gmail/auth-url");
              window.location.assign(data.url);
              return "Opening Google…";
            }, "The Gmail connection could not be started.")}>{status.configured ? "Reconnect Gmail" : "Connect Gmail"}</button>}
            {ready && <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => {
              const { data } = await axiosClient.post<SyncResult>("/gmail/sync");
              await load();
              return describeSync(data);
            }, "The mailbox could not be checked.")}>Check Mail Now</button>}
            {ready && status.pushConfigured && user?.role === "ADMIN" && <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => {
              await axiosClient.post("/gmail/watch");
              await load();
              return "Push notifications renewed.";
            }, "Push notifications could not be renewed.")}>Renew Push Notifications</button>}
          </div>
        </div>
      )}

      <form onSubmit={save} className="mt-4">
        <h3 className="text-sm font-semibold text-slate-800">Hospital and insurer email addresses</h3>
        <p className="mt-0.5 text-xs text-slate-500">Mail from these addresses is matched to patients automatically. Documents from other senders wait on the dashboard to be assigned. The first hospital address (when there is only one) receives the automatic document request.</p>
        <ul className="mt-3 space-y-2">
          {contacts.map((contact, index) => (
            <li key={contact._id ?? `new-${index}`} className="flex flex-wrap items-center gap-2">
              <select aria-label="Contact type" value={contact.kind} disabled={!canEdit} onChange={(event) => update(index, { kind: event.target.value as EmailContact["kind"] })} className={`${inputClass} !w-32`}>
                <option value="HOSPITAL">Hospital</option>
                <option value="INSURER">Insurer</option>
              </select>
              <input aria-label="Contact name" required maxLength={120} value={contact.name} disabled={!canEdit} onChange={(event) => update(index, { name: event.target.value })} placeholder="Name, as written on claims" className={`${inputClass} !w-56`} />
              <input aria-label="Contact email" required type="email" value={contact.email} disabled={!canEdit} onChange={(event) => update(index, { email: event.target.value })} placeholder="address@example.com" className={`${inputClass} !w-64`} />
              {canEdit && <button type="button" aria-label="Remove contact" onClick={() => { setContacts((previous) => previous.filter((_item, position) => position !== index)); setDirty(true); }} className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-700"><Trash2 size={15} /></button>}
            </li>
          ))}
          {contacts.length === 0 && <li className="text-xs text-slate-500">No addresses added yet.</li>}
        </ul>
        {canEdit ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => { setContacts((previous) => [...previous, { kind: "HOSPITAL", name: "", email: "" }]); setDirty(true); }} className={secondaryClass}><Plus size={13} /> Add Address</button>
            <button type="submit" disabled={busy || !dirty} className={primaryClass}>Save Addresses</button>
          </div>
        ) : status && <p className="mt-3 text-xs text-slate-500">{status.allowed ? "Only an administrator can change these." : status.reason}</p>}
      </form>

      {notice && <p role="status" className="mt-3 text-sm text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
    </section>
  );
}
