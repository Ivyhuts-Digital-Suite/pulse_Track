import { useState } from "react";
import { MessageCircle, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { roleLabels } from "../../data/roles";
import type { UserRole } from "../../types";
import type { ClaimPrefill, JourneySummary, StageNumber } from "../../types/journey";
import { JourneyPath } from "../journey/JourneyPath";
import { MailPanel } from "../journey/MailPanel";
import { StageDetailModal } from "../journey/StageDetailModal";
import { UnreadWarnings } from "../journey/UnreadWarnings";
import { useJourneys } from "../journey/useJourneys";

const waitingLabels = { HOSPITAL: "Waiting on hospital", INSURER: "Waiting on insurer" } as const;

const taskClass = "inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-line-strong bg-surface-2 px-2.5 py-1 text-[10px] font-semibold text-ink transition hover:bg-surface-3";

function JourneyCard({ journey, asAdmin, onOpen }: { journey: JourneySummary; asAdmin: boolean; onOpen: (stage: StageNumber) => void }) {
  // The administrator can take any step, but it belongs to a desk, and that is what they are shown.
  const stepping = asAdmin && journey.isMyTurn;
  const mine = journey.isMyTurn && !asAdmin;
  return (
    <article className="rounded-xl border border-line bg-surface p-3.5 shadow-sm transition-colors hover:border-gold/35 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {journey.claimId ? (
            <Link to={`/claims/${journey.claimId}`} className="inline-flex shrink-0 cursor-pointer items-center rounded-full border border-line-strong bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-ink transition hover:bg-surface-3 hover:text-ink">
              {journey.claimNumber}
            </Link>
          ) : (
            <span className="inline-flex shrink-0 items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">{journey.claimNumber}</span>
          )}
          <span className="text-sm font-semibold text-ink">{journey.patientName}</span>
          {journey.uhid && <span className="text-[11px] text-muted">UHID {journey.uhid}</span>}
          <span className="text-muted-dim" aria-hidden="true">•</span>
          <span className="max-w-40 truncate text-xs text-muted" title={journey.diagnosis}>{journey.diagnosis}</span>
          {journey.ward && <><span className="text-muted-dim" aria-hidden="true">•</span><span className="max-w-32 truncate text-xs text-muted" title={journey.ward}>{journey.ward}</span></>}
          <span className="text-muted-dim" aria-hidden="true">•</span>
          <span className="max-w-40 truncate text-xs text-muted" title={journey.insurerTpa}>{journey.insurerTpa}</span>
          {journey.hasDraft && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-800">Draft claim from hospital mail</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {journey.unreadChatCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-1 text-[10px] font-medium text-rose-700" title={`${journey.unreadChatCount} unread messages`}>
              <MessageCircle size={12} /> {journey.unreadChatCount}
            </span>
          )}
          {journey.onHold
            ? <span className="rounded-full bg-surface-4 px-2.5 py-1 text-[10px] font-semibold text-ink" title={journey.holdReason ?? undefined}>On hold: {journey.holdReason}</span>
            : mine
            ? <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-700">Your action</span>
            : journey.waitingOn
              ? <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-semibold text-amber-900">{waitingLabels[journey.waitingOn]}</span>
              : journey.pendingDepartment && <span className="rounded-full bg-surface-3 px-2.5 py-1 text-[10px] font-medium text-muted">Task pending at {roleLabels[journey.pendingDepartment]}</span>}
          {!journey.waitingOn && !journey.onHold && <span className={`max-w-xs text-[11px] leading-tight ${mine ? "font-semibold text-ink" : "text-muted"}`}>{journey.task}</span>}
          {mine
            ? <button type="button" onClick={() => onOpen(journey.currentStage)} className={taskClass}>Go to task →</button>
            : stepping
            ? <button type="button" onClick={() => onOpen(journey.currentStage)} className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-line-strong bg-surface-2 px-2.5 py-1 text-[10px] font-semibold text-ink transition hover:bg-surface-3">Do it on your own</button>
            : <button type="button" onClick={() => onOpen(journey.currentStage)} className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-line-strong bg-surface-2 px-2.5 py-1 text-[10px] font-semibold text-ink transition hover:bg-surface-3">View →</button>}
        </div>
      </div>
      <JourneyPath stages={journey.stages} currentStage={journey.currentStage} closed={journey.closed} onSelect={onOpen} />
    </article>
  );
}

export function PatientClaimJourney({ onStartClaim }: { onStartClaim?: (patientRecordId: string, prefill: ClaimPrefill) => void } = {}) {
  const { user } = useAuth();
  const { journeys, loading, error, lastUpdated, refresh } = useJourneys("active");
  const [departmentFilter, setDepartmentFilter] = useState<UserRole | "YOUR_ACTION" | "WAITING" | "ON_HOLD" | "ALL">("ALL");
  // Held here so the pop-up stays open when a journey leaves the active list.
  const [open, setOpen] = useState<{ journeyId: string; stage: StageNumber } | null>(null);

  // Journeys only waiting on the hospital or the insurer are nobody's task yet, so they count apart.
  const matches = (journey: JourneySummary, key: UserRole | "YOUR_ACTION" | "WAITING" | "ON_HOLD") =>
    key === "YOUR_ACTION" ? journey.isMyTurn : key === "WAITING" ? journey.waitingOn !== null : key === "ON_HOLD" ? journey.onHold : journey.pendingDepartment === key && journey.waitingOn === null;
  const filtered = departmentFilter === "ALL" ? journeys : journeys.filter((journey) => matches(journey, departmentFilter));
  const cards: Array<{ key: "YOUR_ACTION" | "WAITING" | "ON_HOLD" | UserRole; title: string }> = [
    { key: "YOUR_ACTION", title: `Your Action (${roleLabels[user?.role ?? "ADMIN"]})` },
    { key: "CLINICAL", title: "Clinical Team" },
    { key: "TPA_DESK", title: "TPA / Insurance Desk" },
    { key: "WAITING", title: "Waiting on hospital / insurer" },
    { key: "ON_HOLD", title: "On hold" },
  ];

  return (
    <section className="mt-7" aria-labelledby="patient-journey-heading">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="patient-journey-heading" className="text-lg font-semibold text-ink">Patient claim journey</h2>
          <p className="mt-1 text-sm text-muted">Six stages from patient documents to collection. Select any stage to open it.</p>
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && <span className="text-xs text-muted">Updated {lastUpdated.toLocaleTimeString()}</span>}
          <button type="button" onClick={() => void refresh()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-line-strong bg-surface-2 px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-surface-3 disabled:opacity-50">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh Journeys
          </button>
        </div>
      </div>

      <MailPanel journeys={journeys} />
      <UnreadWarnings journeys={journeys} />

      <div className="mb-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Your Action & Department Pending Tasks</p>
          {departmentFilter !== "ALL" && (
            <button type="button" onClick={() => setDepartmentFilter("ALL")} className="rounded-full border border-line-strong bg-surface-3 px-3 py-1 text-xs font-semibold text-ink hover:bg-surface-4 hover:text-ink">All Tasks</button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
          {cards.map((card) => {
            const items = journeys.filter((journey) => matches(journey, card.key));
            const isActive = departmentFilter === card.key;
            return (
              <article key={card.key} className={`min-w-0 rounded-xl border p-3 ${isActive ? "border-line-strong bg-surface-3/60" : "border-line bg-surface"}`}>
                <button type="button" onClick={() => setDepartmentFilter(card.key)} className="block w-full text-left" aria-pressed={isActive}>
                  <p className="truncate text-xs font-semibold text-muted" title={card.title}>{card.title}</p>
                  <p className="mt-1 text-2xl font-semibold text-ink">{items.length}</p>
                </button>
                {items.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {items.slice(0, 3).map((journey) => (
                      <button key={journey.journeyId} type="button" onClick={() => setOpen({ journeyId: journey.journeyId, stage: journey.currentStage })} className="max-w-full truncate rounded-full bg-surface-3 px-2 py-0.5 text-[10px] font-medium text-muted hover:bg-surface-3 hover:text-ink" title={journey.task}>
                        {journey.patientName}
                      </button>
                    ))}
                    {items.length > 3 && <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[10px] font-medium text-muted">+{items.length - 3}</span>}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>

      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading && journeys.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface p-6 text-sm text-muted">Loading patient journeys…</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface p-6 text-sm text-muted">
          {departmentFilter === "ALL" ? "No active patient journeys. Register a patient to start one." : "No pending tasks for this department."}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((journey) => <JourneyCard key={journey.journeyId} journey={journey} asAdmin={user?.role === "ADMIN"} onOpen={(stage) => setOpen({ journeyId: journey.journeyId, stage })} />)}
        </div>
      )}

      {open && <StageDetailModal key={open.journeyId} journeyId={open.journeyId} initialStage={open.stage} onStartClaim={onStartClaim} onClose={() => setOpen(null)} />}
    </section>
  );
}
