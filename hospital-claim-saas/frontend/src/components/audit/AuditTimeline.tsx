import { useEffect, useState } from "react";
import { axiosClient } from "../../api/axiosClient";
import type { AuditEvent } from "../../types";

export function AuditTimeline({ caseId }: { caseId: string }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    axiosClient.get<AuditEvent[]>(`/audit/${caseId}`)
      .then(({ data }) => setEvents(data))
      .catch(() => setError("Unable to load the activity timeline."));
  }, [caseId]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold">Activity</h2>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <ol className="mt-4 space-y-4">
        {events.map((event) => <li key={event._id} className="border-l-2 border-teal-200 pl-3"><p className="text-sm font-medium text-slate-800">{event.action.replace(/_/g, " ")}</p><p className="text-xs text-slate-500">{new Date(event.createdAt).toLocaleString()}</p></li>)}
        {!error && events.length === 0 && <li className="text-sm text-slate-500">No activity recorded.</li>}
      </ol>
    </section>
  );
}
