import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Clock3, Layers3, Plus, X } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { axiosClient } from "../api/axiosClient";
import { useJourneys } from "../components/journey/useJourneys";
import { stageNumbers, stageShortTitles, type ClaimPrefill } from "../types/journey";
import { PatientClaimJourney } from "../components/dashboard/PatientClaimJourney";
import { RegisterPatientModal } from "../components/patients/RegisterPatientModal";
import { errorMessage } from "../components/journey/ui";
import { closeDelay, showSuccess } from "../lib/toast";
import type { ClaimCase } from "../types";
import type { StaffAccount } from "../data/demoStaff";
import { getDiagnosisOptions, getPayerOptions, getWardDepartmentOptions, idProofTypes } from "../data/claimOptions";
import { SmartCombobox } from "../components/SmartCombobox";

interface RegisteredPatient {
  _id: string;
  uhid: string;
  fullName: string;
  dateOfBirth?: string;
  age?: number;
  gender?: string;
  address?: string;
}

interface DashboardClaimForm {
  patientRecordId: string;
  patientName: string;
  patientId: string;
  dateOfBirth: string;
  age: string;
  gender: string;
  address: string;
  idProofType: string;
  consentSigned: boolean;
  admissionDate: string;
  wardDepartment: string;
  insurer: string;
  diagnosis: string;
  estimatedAmount: string;
  policyNumber: string;
}

export function DashboardPage() {
  const { journeys, error } = useJourneys("all");
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [claims, setClaims] = useState<ClaimCase[]>([]);
  const [staff, setStaff] = useState<StaffAccount[]>([]);
  const [registeredPatients, setRegisteredPatients] = useState<RegisteredPatient[]>([]);
  const [claimFormOpen, setClaimFormOpen] = useState(false);
  const [claimForm, setClaimForm] = useState<DashboardClaimForm | null>(null);
  const [claimError, setClaimError] = useState("");
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  /** Set for a moment after the claim is created, before the form closes. */
  const [claimDone, setClaimDone] = useState(false);
  useEffect(() => {
    axiosClient.get<ClaimCase[]>("/claims").then(({ data }) => setClaims(data)).catch(() => setClaims([]));
    axiosClient.get<StaffAccount[]>("/users/active").then(({ data }) => setStaff(data)).catch(() => setStaff([]));
    const loadPatients = () => void axiosClient.get<RegisteredPatient[]>("/patients").then(({ data }) => setRegisteredPatients(data)).catch(() => undefined);
    loadPatients();
    window.addEventListener("claims-updated", loadPatients);
    return () => window.removeEventListener("claims-updated", loadPatients);
  }, []);

  const wardOptions = useMemo(() => getWardDepartmentOptions(staff), [staff]);
  const insurerOptions = useMemo(() => getPayerOptions(staff, claims), [staff, claims]);
  const diagnosisOptions = useMemo(() => getDiagnosisOptions(claims), [claims]);

  const active = journeys.filter((journey) => !journey.closed);
  const completed = journeys.length - active.length;
  const cards = [
    // The Claims page has two views: active journeys at every stage, and completed ones.
    { title: "Patient journeys", value: journeys.length, icon: Layers3, sub: `${active.length} active ${active.length === 1 ? "journey" : "journeys"}`, to: "/claims", hint: "Open patient journeys" },
    { title: "In progress", value: active.length, icon: Clock3, sub: `${active.length} pending review`, to: "/claims", hint: "Open claims in progress" },
    { title: "Completed", value: completed, icon: ClipboardCheck, sub: `${completed} completed ${completed === 1 ? "claim" : "claims"}`, to: "/claims?status=completed", hint: "Open completed claims" },
  ];
  const navigate = useNavigate();

  function openStartClaim(patientId: string, prefill: ClaimPrefill): void {
    const patient = registeredPatients.find((item) => item._id === patientId);
    if (!patient) return;
    setClaimForm({
      patientRecordId: patient._id,
      patientName: patient.fullName,
      patientId: patient.uhid,
      dateOfBirth: patient.dateOfBirth ? patient.dateOfBirth.slice(0, 10) : "",
      age: patient.age === undefined ? "" : String(patient.age),
      gender: patient.gender ?? "",
      address: patient.address ?? "",
      idProofType: prefill.idProofType ?? "",
      consentSigned: false,
      admissionDate: new Date().toISOString().slice(0, 10),
      wardDepartment: "",
      insurer: prefill.insurer ?? "",
      diagnosis: prefill.diagnosis ?? "",
      estimatedAmount: prefill.estimatedAmount ?? "",
      policyNumber: prefill.policyNumber ?? "",
    });
    setClaimError("");
    setClaimFormOpen(true);
  }

  async function submitStartClaim(): Promise<void> {
    if (!claimForm) return;
    if (!claimForm.insurer.trim()) {
      setClaimError("Enter the insurer or TPA.");
      return;
    }
    setClaimSubmitting(true);
    setClaimError("");
    try {
      await axiosClient.post("/claims", {
        patientRecordId: claimForm.patientRecordId,
        registration: { consentSigned: claimForm.consentSigned, idProofType: claimForm.idProofType },
        patient: {
          name: claimForm.patientName,
          patientId: claimForm.patientId,
          ...(claimForm.dateOfBirth ? { dateOfBirth: claimForm.dateOfBirth } : {}),
          ...(claimForm.age ? { age: Number(claimForm.age) } : {}),
          ...(claimForm.gender ? { gender: claimForm.gender } : {}),
          ...(claimForm.address ? { address: claimForm.address } : {}),
        },
        encounter: {
          admissionDate: claimForm.admissionDate,
          wardDepartment: claimForm.wardDepartment,
          diagnosis: claimForm.diagnosis,
          estimatedAmount: Number(claimForm.estimatedAmount),
        },
        policy: {
          ...(claimForm.insurer ? { insurer: claimForm.insurer } : {}),
          policyNumber: claimForm.policyNumber.trim(),
        },
      });
      showSuccess("Claim created successfully.");
      setClaimDone(true);
      window.setTimeout(() => {
        setClaimFormOpen(false);
        setClaimDone(false);
      }, closeDelay);
      window.dispatchEvent(new CustomEvent("claims-updated"));
      await axiosClient.get<ClaimCase[]>("/claims").then(({ data }) => setClaims(data)).catch(() => undefined);
    } catch (failure) {
      setClaimError(errorMessage(failure, "Unable to create the claim."));
    } finally {
      setClaimSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-2xl font-bold text-ink">Claims overview</h1><p className="mt-1 text-sm text-muted">Track cashless claims across the hospital workflow.</p></div>
        <button type="button" onClick={() => setRegistrationOpen(true)} className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-on-gold shadow-sm transition-[background-color,box-shadow] hover:bg-gold-hover hover:shadow-[0_0_0_1px_rgb(var(--pt-gold)/0.45),0_8px_24px_-6px_rgb(var(--pt-gold)/0.45)]"><Plus size={17} /> Register New Patient</button>
      </div>
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        {cards.map(({ title, value, icon: Icon, sub, to, hint }) => <Link key={title} to={to} aria-label={`${hint}: ${value}`} onKeyDown={(event) => { if (event.key === " ") { event.preventDefault(); navigate(to); } }} className="block cursor-pointer rounded-xl border border-line bg-surface p-5 shadow-sm transition-colors hover:border-gold/40 hover:bg-gold/5 focus:outline-none focus-visible:border-gold/60 focus-visible:ring-2 focus-visible:ring-gold/70"><div className="flex items-start justify-between gap-3"><p className="text-sm font-medium text-muted">{title}</p><span className="rounded-lg border border-gold/25 bg-gold/10 p-2" aria-hidden="true"><Icon size={18} className="text-gold" /></span></div><p className="mt-2 text-4xl font-bold tabular-nums tracking-tight text-ink">{value}</p><p className="mt-1 text-xs text-muted-dim">{sub}</p></Link>)}
      </div>
      <PatientClaimJourney onStartClaim={openStartClaim} />
      <section className="mt-7 rounded-xl border border-line bg-surface p-5">
        <h2 className="font-semibold">Active journeys by stage</h2>
        <div className="mt-4 divide-y divide-line">
          {stageNumbers.map((stage) => (
            <Link key={stage} to={`/claims?stage=${stage}`} className="flex cursor-pointer justify-between rounded-lg px-3 py-2.5 text-sm transition hover:bg-surface-3 hover:text-ink">
              <span className="text-muted">{stage}. {stageShortTitles[stage]}</span>
              <span className="font-semibold">{active.filter((journey) => journey.currentStage === stage).length}</span>
            </Link>
          ))}
        </div>
      </section>
      {registrationOpen && (
        <RegisterPatientModal
          onClose={() => setRegistrationOpen(false)}
          onRegistered={() => {
            setRegistrationOpen(false);
            window.dispatchEvent(new CustomEvent("claims-updated"));
            void axiosClient.get<ClaimCase[]>("/claims").then(({ data }) => setClaims(data)).catch(() => undefined);
          }}
          wardOptions={wardOptions}
          insurerOptions={insurerOptions}
          diagnosisOptions={diagnosisOptions}
        />
      )}
      {claimFormOpen && claimForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-backdrop/75 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !claimSubmitting) setClaimFormOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-label="Start a new claim" className="my-auto w-full max-w-3xl rounded-2xl bg-surface shadow-xl">
            <div className="flex items-start justify-between border-b border-line px-6 py-5">
              <div>
                <h2 className="text-lg font-semibold">Start a new claim</h2>
                <p className="mt-1 text-sm text-muted">{claimForm.patientName} · {claimForm.patientId}</p>
              </div>
              <button type="button" disabled={claimSubmitting} onClick={() => setClaimFormOpen(false)} className="rounded-lg p-2 text-muted hover:bg-surface-3"><X size={18} /></button>
            </div>
            <form onSubmit={(event) => { event.preventDefault(); void submitStartClaim(); }} className="max-h-[75vh] space-y-5 overflow-y-auto px-6 py-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium">Full Name *<input required value={claimForm.patientName} readOnly className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2" /></label>
                <label className="text-sm font-medium">Patient ID / UHID (Aadhaar Number) *<input required value={claimForm.patientId} readOnly className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2" /></label>
                <label className="text-sm font-medium">Date of Birth<input type="date" value={claimForm.dateOfBirth} readOnly className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2" /></label>
                <label className="text-sm font-medium">Age<input type="number" value={claimForm.age} readOnly className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2" /></label>
                <label className="text-sm font-medium">Gender<input value={claimForm.gender} readOnly className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2" /></label>
                <label className="text-sm font-medium">ID Proof Type *<select required value={claimForm.idProofType} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, idProofType: event.target.value }))} className="mt-1 w-full rounded-lg border border-line px-3 py-2"><option value="">Select ID proof type</option>{idProofTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
                <label className="flex items-start gap-2 text-sm font-medium text-muted sm:col-span-2"><input required type="checkbox" checked={claimForm.consentSigned} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, consentSigned: event.target.checked }))} className="mt-0.5 h-4 w-4 accent-gold" /><span>Patient consent has been signed <span className="text-red-600">*</span></span></label>
                <label className="text-sm font-medium sm:col-span-2">Residential Address<textarea value={claimForm.address} readOnly className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2" /></label>
                <label className="text-sm font-medium">Admission Date *<input required type="date" value={claimForm.admissionDate} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, admissionDate: event.target.value }))} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
                <div><label htmlFor="dashboard-ward" className="text-sm font-medium">Ward / Department</label><SmartCombobox id="dashboard-ward" value={claimForm.wardDepartment} options={wardOptions} onChange={(value) => setClaimForm((previous) => previous && ({ ...previous, wardDepartment: value }))} placeholder="Choose or enter a ward" /></div>
                <div><label htmlFor="dashboard-insurer" className="text-sm font-medium">Insurer / TPA</label><SmartCombobox id="dashboard-insurer" value={claimForm.insurer} options={insurerOptions} onChange={(value) => setClaimForm((previous) => previous && ({ ...previous, insurer: value }))} placeholder="Choose or enter the insurer or TPA" /></div>
                <div className="sm:col-span-2"><label htmlFor="dashboard-diagnosis" className="text-sm font-medium">Provisional Diagnosis</label><SmartCombobox id="dashboard-diagnosis" value={claimForm.diagnosis} options={diagnosisOptions} onChange={(value) => setClaimForm((previous) => previous && ({ ...previous, diagnosis: value }))} placeholder="Choose or enter diagnosis" /></div>
                <label className="text-sm font-medium sm:col-span-2">Policy Number<input maxLength={80} value={claimForm.policyNumber} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, policyNumber: event.target.value }))} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
                <label className="text-sm font-medium sm:col-span-2">Estimated Claim Amount *<input required type="number" min="0" step="0.01" value={claimForm.estimatedAmount} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, estimatedAmount: event.target.value }))} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
              </div>
              {claimError && <p className="text-sm text-red-600">{claimError}</p>}
              <div className="flex justify-end gap-3 border-t border-line pt-4">
                <button type="button" disabled={claimSubmitting} onClick={() => setClaimFormOpen(false)} className="rounded-lg border border-line px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={claimSubmitting || claimDone} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-on-gold">{claimDone ? "Claim Created ✓" : claimSubmitting ? "Creating…" : "Create Patient Claim"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
