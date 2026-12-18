/** The messages waiting for a person to file them, with the registered patients each sender address belongs to. */
import { listUnmatchedEmails } from "../../repositories/email.repository";
import { listJourneys } from "../../repositories/journey.repository";
import { listTenantPatients } from "../../repositories/patient.repository";
import { episodeSummary } from "../journeys/journey.episodes";

export async function waitingEmails(hospitalId: string) {
  const emails = await listUnmatchedEmails(hospitalId);
  if (emails.length === 0) return [];
  const [patients, journeys] = await Promise.all([listTenantPatients(hospitalId), listJourneys(hospitalId)]);
  const owners = patients.map((patient) => ({
    patient,
    addresses: new Set([
      patient.email,
      ...(patient.otherEmails ?? []),
      ...journeys.filter((journey) => journey.patientId === patient._id).map((journey) => journey.data.patientEmail),
    ].filter(Boolean).map((address) => address!.toLowerCase())),
  }));
  const summaries = new Map<string, Awaited<ReturnType<typeof episodeSummary>>>();
  // The patient each email was registered as. Such an email is only ever filed on them, never offered as a match.
  const registeredFrom = new Map(journeys.flatMap((journey) => {
    const patient = patients.find((item) => item._id === journey.patientId);
    return journey.data.sourceEmailId && patient
      ? [[journey.data.sourceEmailId, { patientId: patient._id, fullName: patient.fullName, journeyId: journey._id }] as const]
      : [];
  }));
  return Promise.all(emails.map(async (email) => {
    const registeredAs = registeredFrom.get(email._id);
    if (registeredAs) return { ...email, senderPatients: [], registeredAs };
    const senderPatients = [];
    for (const { patient, addresses } of owners) {
      if (email.direction !== "INBOUND" || !addresses.has(email.fromAddress)) continue;
      let summary = summaries.get(patient._id);
      if (!summary) {
        summary = await episodeSummary(hospitalId, patient);
        summaries.set(patient._id, summary);
      }
      senderPatients.push(summary);
    }
    return { ...email, senderPatients };
  }));
}
