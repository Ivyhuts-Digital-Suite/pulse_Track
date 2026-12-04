import { useEffect, useState } from "react";
import type { JourneySummary } from "../../types/journey";
import { extractJourney, unreadable } from "./autoExtract";
import { secondaryClass } from "./ui";

/** Documents that could not be read after several tries, named so that nobody assumes they were. */
export function UnreadWarnings({ journeys }: { journeys: JourneySummary[] }) {
  const [, setSeen] = useState(0);
  useEffect(() => {
    const changed = () => setSeen((value) => value + 1);
    window.addEventListener("journey-extraction", changed);
    return () => window.removeEventListener("journey-extraction", changed);
  }, []);

  const waiting = new Map<string, string[]>();
  for (const failure of unreadable()) waiting.set(failure.journeyId, [...waiting.get(failure.journeyId) ?? [], failure.name]);
  if (waiting.size === 0) return null;
  return (
    <ul className="mb-4 space-y-2">
      {[...waiting].map(([journeyId, names]) => (
        <li key={journeyId} role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <span>Could not read {names.join(", ")} for {journeys.find((journey) => journey.journeyId === journeyId)?.patientName ?? "a patient"}. Check the file on its stage and enter the details, or try again.</span>
          <button type="button" onClick={() => void extractJourney(journeyId, { retry: true }).catch(() => undefined)} className={secondaryClass}>Try again</button>
        </li>
      ))}
    </ul>
  );
}
