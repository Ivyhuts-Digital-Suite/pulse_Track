import { useCallback, useEffect, useState } from "react";
import { HardDrive } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import { useAuth } from "../../context/AuthContext";
import type { DriveMoveResult, DriveStatus } from "../../types/journey";
import { errorMessage, secondaryClass } from "./ui";
import { confirmDialog } from "../../lib/confirm";

export function DriveSettings() {
  const { user } = useAuth();
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data } = await axiosClient.get<DriveStatus>("/drive/status");
    setStatus(data);
  }, []);

  useEffect(() => {
    load().catch(() => setError("Unable to load the Google Drive settings."));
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

  const ready = status?.allowed === true && status.configured;

  return (
    <section className="rounded-xl border border-line bg-surface p-5 lg:col-span-2">
      <div className="flex items-center gap-3"><HardDrive className="text-ink" /><div><h2 className="font-semibold">Google Drive storage</h2><p className="text-sm text-muted">Where uploaded and emailed documents are kept.</p></div></div>

      {status && (
        <div className="mt-4 rounded-lg bg-surface-2 p-3 text-sm text-muted">
          <p>{ready ? `Connected${status.email ? ` as ${status.email}` : ""}. New documents are saved in the "${status.folderName}" folder, one sub-folder per patient journey.` : status.reason}</p>
          {!status.configured && status.allowed && <p className="mt-1 text-xs text-muted">Fill in the GOOGLE_DRIVE_ values in the backend environment. Until then documents are kept in the database.</p>}
          {ready && <p className="mt-1 text-xs text-muted">{status.waiting === 0 ? "No documents are waiting to be moved." : `${status.waiting} earlier document${status.waiting === 1 ? " is" : "s are"} still held in the database.`}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {status.canConnect && <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => {
              const { data } = await axiosClient.get<{ url: string }>("/drive/auth-url");
              window.location.assign(data.url);
              return "Opening Google…";
            }, "The Google Drive connection could not be started.")}>{status.configured ? "Reconnect Google Drive" : "Connect Google Drive"}</button>}
            {ready && user?.role === "ADMIN" && status.waiting > 0 && <button type="button" disabled={busy} className={secondaryClass} onClick={async () => {
              if (!await confirmDialog({ title: "Move earlier documents into Google Drive?", message: "Their database copies are cleared once Drive confirms them. Every site that uses this database then needs the same Drive settings to open them.", confirmLabel: "Move to Drive" })) return;
              void run(async () => {
                const { data } = await axiosClient.post<DriveMoveResult>("/drive/move");
                await load();
                return [`Moved ${data.moved}`, data.failed ? `${data.failed} failed` : "", data.unreadable ? `${data.unreadable} had no stored copy` : "", data.waiting ? `${data.waiting} still waiting, run it again` : ""].filter(Boolean).join(", ") + ".";
              }, "The documents could not be moved.");
            }}>Move Earlier Documents to Drive</button>}
          </div>
        </div>
      )}

      {notice && <p role="status" className="mt-3 text-sm text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
    </section>
  );
}
