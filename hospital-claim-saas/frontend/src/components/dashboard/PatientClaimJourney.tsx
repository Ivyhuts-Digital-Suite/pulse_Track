import { useCallback, useEffect, useRef, useState } from "react";
import { MessageCircle, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import axios from "axios";
import { axiosClient } from "../../api/axiosClient";
import { useAuth } from "../../context/AuthContext";
import type { PatientClaimJourney, UserRole } from "../../types";
import { JourneyMap } from "./JourneyMap";

const departmentLabels: Record<UserRole, string> = {
  ADMIN: "Admin",
  FRONT_DESK: "Front Desk",
  CLINICAL: "Clinical",
  TPA_DESK: "TPA Desk",
};


function JourneyCard({ journey, onStartClaim }: { journey: PatientClaimJourney; onStartClaim?: (patientId: string) => void }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {journey.isAwaitingClaim ? (
            <span className="inline-flex shrink-0 items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {journey.claimNumber}
            </span>
          ) : (
            <Link
              to={journey.actionUrl}
              className="inline-flex shrink-0 cursor-pointer items-center rounded-full border border-teal-600 bg-teal-50/40 px-2 py-0.5 text-[10px] font-semibold text-teal-700 transition hover:bg-teal-600 hover:text-white"
            >
              {journey.claimNumber}
            </Link>
          )}
            <span className="text-sm font-semibold text-slate-900">{journey.patientName}</span>
            {journey.uhid && <span className="text-[11px] text-slate-500">{/^uhid/i.test(journey.uhid) ? journey.uhid : `UHID ${journey.uhid}`}</span>}
            <span className="text-slate-300" aria-hidden="true">•</span>
            <span className="max-w-40 truncate text-xs text-slate-600" title={journey.diagnosis}>{journey.diagnosis}</span>
            {journey.ward && <><span className="text-slate-300" aria-hidden="true">•</span><span className="max-w-32 truncate text-xs text-slate-500" title={journey.ward}>{journey.ward}</span></>}
            <span className="text-slate-300" aria-hidden="true">•</span>
            <span className="max-w-40 truncate text-xs text-slate-500" title={journey.insurerTpa}>{journey.insurerTpa}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {journey.unreadChatCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-1 text-[10px] font-medium text-rose-700" title={`${journey.unreadChatCount} unread messages`}>
              <MessageCircle size={12} /> {journey.unreadChatCount}
            </span>
          )}
            {journey.pendingDepartment && (
              <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-600">
                {departmentLabels[journey.pendingDepartment]}
              </span>
            )}
            <span className={`max-w-xs text-[11px] leading-tight ${journey.isMyTurn ? "font-semibold text-slate-800" : "text-slate-500"}`} title={journey.statusLabel}>
              {journey.statusLabel}
            </span>
          {journey.pendingDepartment && (
            journey.isAwaitingClaim ? (
            <button
              type="button"
              onClick={() => journey.patientProfile && onStartClaim?.(journey.patientProfile.patientId)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-teal-600 px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap text-white shadow-sm transition hover:bg-teal-700"
            >
              {journey.actionLabel ?? "Start Claim →"}
            </button>
            ) : (
            <Link
              to={journey.actionUrl}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-teal-600 px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap text-white shadow-sm transition hover:bg-teal-700"
            >
              {journey.isMyTurn ? "Do Your Task →" : "Go to Task →"}
            </Link>
            )
          )}
        </div>
      </div>

      <JourneyMap journey={journey} onStartClaim={onStartClaim} />
    </article>
  );
}

export function PatientClaimJourney({ onStartClaim }: { onStartClaim?: (patientId: string) => void } = {}) {
  const { user } = useAuth();
  const [journeys, setJourneys] = useState<PatientClaimJourney[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<UserRole | "YOUR_ACTION" | "ALL">("ALL");
  const refreshingRef = useRef(false);

  const refresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    try {
      const { data } = await axiosClient.get<{ journeys: PatientClaimJourney[] }>("/claims/journeys");
      setJourneys(data.journeys);
      setError("");
      setLastUpdated(new Date());
    } catch (requestError: unknown) {
      const status = axios.isAxiosError(requestError) ? requestError.response?.status : undefined;
      const responseData: unknown = axios.isAxiosError(requestError) ? requestError.response?.data : undefined;
      const responseMessage = typeof responseData === "object" && responseData !== null &&
        "message" in responseData && typeof responseData.message === "string"
        ? responseData.message
        : undefined;
      const message = responseMessage ??
        (requestError instanceof Error ? requestError.message : String(requestError));
      console.error("Unable to load patient claim journeys", { status, message, error: requestError });
      if (status === 401) {
        setError("");
        return;
      }
      setError(
        `Unable to load patient claim journeys${status ? ` (HTTP ${status})` : ""}: ${message}`,
      );
    } finally {
      setLoading(false);
      refreshingRef.current = false;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 15000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    const onClaimsUpdated = () => void refresh();
    window.addEventListener("claims-updated", onClaimsUpdated);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("claims-updated", onClaimsUpdated);
    };
  }, [refresh]);

  const pendingJourneys = journeys.filter((journey) => journey.pendingDepartment !== null);
  const yourActionJourneys = journeys.filter((journey) => journey.isMyTurn);
  const assessVerifyJourneys = journeys.filter((journey) => !journey.isAwaitingClaim && journey.stage === "02_ASSESS_VERIFY");
  const frontDeskJourneys = [
    ...pendingJourneys.filter((journey) => journey.pendingDepartment === "FRONT_DESK"),
    ...assessVerifyJourneys,
  ];
  const clinicalJourneys = [
    ...pendingJourneys.filter((journey) => journey.pendingDepartment === "CLINICAL"),
    ...assessVerifyJourneys,
  ];
  const tpaJourneys = pendingJourneys.filter((journey) => journey.pendingDepartment === "TPA_DESK");
  const filteredJourneys = departmentFilter === "ALL"
    ? journeys
    : departmentFilter === "YOUR_ACTION"
      ? journeys.filter((journey) => journey.isMyTurn)
      : journeys.filter((journey) => journey.pendingDepartment === departmentFilter);

  const summaryCards: Array<{
    key: "YOUR_ACTION" | UserRole;
    title: string;
    count: number;
    items: PatientClaimJourney[];
  }> = [
    {
      key: "YOUR_ACTION",
      title: `Your Action (${departmentLabels[user?.role ?? "ADMIN"]})`,
      count: yourActionJourneys.length,
      items: yourActionJourneys,
    },
    {
      key: "FRONT_DESK",
      title: "Patient / Front Desk",
      count: frontDeskJourneys.length,
      items: frontDeskJourneys,
    },
    {
      key: "CLINICAL",
      title: "Clinical Team / EHR",
      count: clinicalJourneys.length,
      items: clinicalJourneys,
    },
    {
      key: "TPA_DESK",
      title: "Insurance / TPA Desk",
      count: tpaJourneys.length,
      items: tpaJourneys,
    },
  ];

  return (
    <section className="mt-7" aria-labelledby="patient-journey-heading">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="patient-journey-heading" className="text-lg font-semibold text-slate-900">Patient claim journey</h2>
          <p className="mt-1 text-sm text-slate-500">Live workflow progress and actions for your hospital team.</p>
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && <span className="text-xs text-slate-500">Updated {lastUpdated.toLocaleTimeString()}</span>}
          <button type="button" onClick={() => void refresh()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh Journeys
          </button>
        </div>
      </div>

      <div className="mb-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Your Action & Department Pending Tasks</p>
          {departmentFilter !== "ALL" && (
            <button
              type="button"
              onClick={() => setDepartmentFilter("ALL")}
              className="rounded-full border border-teal-600 bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-700 hover:bg-teal-600 hover:text-white"
            >
              All Tasks
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {summaryCards.map((card) => {
            const filterRole = card.key;
            const isActive = departmentFilter === card.key;
            return (
              <article
                key={card.key}
                className={`min-w-0 rounded-xl border p-3 ${
                  isActive ? "border-teal-600 bg-teal-50/60" : "border-slate-200 bg-white"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setDepartmentFilter(filterRole)}
                  className="block w-full text-left"
                  aria-pressed={isActive}
                >
                  <p className="truncate text-xs font-semibold text-slate-700" title={card.title}>{card.title}</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">{card.count}</p>
                </button>
                {card.items.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {card.items.slice(0, 3).map((journey) => (
                      journey.isAwaitingClaim ? (
                        <button
                          type="button"
                          key={journey.claimId}
                          onClick={() => journey.patientProfile && onStartClaim?.(journey.patientProfile.patientId)}
                          className="max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-teal-100 hover:text-teal-800"
                          title={journey.patientName}
                        >
                          Start Claim →
                        </button>
                      ) : (
                        <Link
                          key={journey.claimId}
                          to={journey.actionUrl}
                          className="max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-teal-100 hover:text-teal-800"
                          title={journey.patientName}
                        >
                          {journey.patientName}
                        </Link>
                      )
                    ))}
                    {card.items.length > 3 && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                        +{card.items.length - 3}
                      </span>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>

      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading && journeys.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading patient journeys…</div>
      ) : filteredJourneys.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          {departmentFilter === "ALL" ? (
            <>
              All active patient claims are up to date.{" "}
              <Link
                to="/claims"
                className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-md border border-teal-600 bg-teal-50/40 px-2.5 py-1 text-xs font-medium text-teal-700 transition hover:bg-teal-600 hover:text-white"
              >
                View claims <span aria-hidden="true">→</span>
              </Link>
            </>
          ) : (
            "No pending tasks for this department."
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredJourneys.map((journey) => <JourneyCard key={journey.claimId} journey={journey} onStartClaim={onStartClaim} />)}
        </div>
      )}
    </section>
  );
}
