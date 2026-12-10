/** A patient keeps one profile; each illness or admission is its own six-stage journey (episode). */
import { findTenantClaim } from "../../repositories/claim.repository";
import { listJourneys, type JourneyRecord } from "../../repositories/journey.repository";

/** The patient's journeys that are still in progress, most recently active first. */
export async function openEpisodes(hospitalId: string, patientId: string): Promise<JourneyRecord[]> {
  const open: JourneyRecord[] = [];
  for (const journey of (await listJourneys(hospitalId)).filter((item) => item.patientId === patientId)) {
    // Collected or closed claims are finished episodes.
    if (journey.data.collection || journey.data.rejection) continue;
    if (journey.claimId) {
      const claim = await findTenantClaim(journey.claimId, hospitalId);
      if (!claim || claim.isClosed) continue;
    }
    open.push(journey);
  }
  return open;
}

/** What an operator needs to know before attaching documents to a registered patient. */
export async function episodeSummary(hospitalId: string, patient: { _id: string; fullName: string }) {
  const open = await openEpisodes(hospitalId, patient._id);
  const active = currentEpisode(open);
  return {
    patientId: patient._id,
    fullName: patient.fullName,
    activeJourneyId: active?._id ?? null,
    activeHasClaim: Boolean(active?.claimId),
    // A journey still waiting for its claim is already a fresh episode.
    canStartNew: !open.some((journey) => !journey.claimId),
  };
}

/** Where new documents go: a journey still waiting for its claim, otherwise the active claim. */
export function currentEpisode(open: JourneyRecord[]): JourneyRecord | null {
  return open.find((journey) => !journey.claimId) ?? open[0] ?? null;
}
