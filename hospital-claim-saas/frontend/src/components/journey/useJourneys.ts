import { useCallback, useEffect, useRef, useState } from "react";
import { axiosClient } from "../../api/axiosClient";
import type { JourneySummary } from "../../types/journey";
import { errorMessage } from "./ui";

/** Journeys for a view, refreshed while the page is visible and whenever claim data changes. */
export function useJourneys(status: "active" | "completed" | "all") {
  const [journeys, setJourneys] = useState<JourneySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const { data } = await axiosClient.get<{ journeys: JourneySummary[] }>("/journeys", { params: { status } });
      if (request !== sequence.current) return;
      setJourneys(data.journeys);
      setError("");
      setLastUpdated(new Date());
    } catch (failure) {
      if (request === sequence.current) setError(`Unable to load patient claim journeys: ${errorMessage(failure, "please try again")}`);
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    setLoading(true);
    void refresh();
    const whenVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = window.setInterval(whenVisible, 15000);
    const onUpdated = () => void refresh();
    document.addEventListener("visibilitychange", whenVisible);
    window.addEventListener("claims-updated", onUpdated);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", whenVisible);
      window.removeEventListener("claims-updated", onUpdated);
    };
  }, [refresh]);

  return { journeys, loading, error, lastUpdated, refresh };
}
