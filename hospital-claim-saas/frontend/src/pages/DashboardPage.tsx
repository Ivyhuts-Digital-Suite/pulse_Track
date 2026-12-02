import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Clock3, Layers3, Plus, X } from "lucide-react";
import { Link } from "react-router-dom";
import { axiosClient } from "../api/axiosClient";
import { workflowLabels, workflowStages, type WorkflowStage } from "../types";
import { PatientClaimJourney } from "../components/dashboard/PatientClaimJourney";
import { RegisterPatientModal } from "../components/patients/RegisterPatientModal";
import type { ClaimCase } from "../types";
import type { StaffAccount } from "../data/demoStaff";
import { getDiagnosisOptions, getPayerOptions, getTpaOptionLabels, getTpaOptions, getWardDepartmentOptions, idProofTypes } from "../data/claimOptions";
import { SmartCombobox } from "../components/SmartCombobox";

interface StageCount { _id: WorkflowStage; count: number; closedCount?: number }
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
  tpa: string;
  diagnosis: string;
  estimatedAmount: string;
}

export function DashboardPage() {
  const [counts, setCounts] = useState<StageCount[]>([]);
  const [error, setError] = useState("");
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [claims, setClaims] = useState<ClaimCase[]>([]);
  const [staff, setStaff] = useState<StaffAccount[]>([]);
  const [registeredPatients, setRegisteredPatients] = useState<RegisteredPatient[]>([]);
  const [claimFormOpen, setClaimFormOpen] = useState(false);
  const [claimForm, setClaimForm] = useState<DashboardClaimForm | null>(null);
  const [claimError, setClaimError] = useState("");
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  useEffect(() => {
    axiosClient.get<StageCount[]>("/claims/summary/stages")
      .then(({ data }) => setCounts(data))
      .catch(() => setError("Unable to load claims summary."));
    axiosClient.get<ClaimCase[]>("/claims").then(({ data }) => setClaims(data)).catch(() => setClaims([]));
    axiosClient.get<StaffAccount[]>("/users/active").then(({ data }) => setStaff(data)).catch(() => setStaff([]));
    axiosClient.get<RegisteredPatient[]>("/patients").then(({ data }) => setRegisteredPatients(data)).catch(() => setRegisteredPatients([]));
  }, []);

  const wardOptions = useMemo(() => getWardDepartmentOptions(staff), [staff]);
  const insurerOptions = useMemo(() => getPayerOptions(staff, claims), [staff, claims]);
  const tpaOptions = useMemo(() => getTpaOptions(staff, claims), [staff, claims]);
  const tpaLabels = useMemo(() => getTpaOptionLabels(staff), [staff]);
  const diagnosisOptions = useMemo(() => getDiagnosisOptions(claims), [claims]);

  const total = counts.reduce((sum, item) => sum + item.count, 0);
  const cards = [
    { title: "Total claims", value: total, icon: Layers3 },
    { title: "In progress", value: total - (counts.find((item) => item._id === "07_SETTLE_CLOSE")?.closedCount ?? 0), icon: Clock3 },
    { title: "Settled", value: counts.find((item) => item._id === "07_SETTLE_CLOSE")?.closedCount ?? 0, icon: ClipboardCheck },
  ];

  function openStartClaim(patientId: string): void {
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
      idProofType: "",
      consentSigned: false,
      admissionDate: new Date().toISOString().slice(0, 10),
      wardDepartment: "",
      insurer: "",
      tpa: "",
      diagnosis: "",
      estimatedAmount: "",
    });
    setClaimError("");
    setClaimFormOpen(true);
  }

  async function submitStartClaim(): Promise<void> {
    if (!claimForm) return;
    if (!claimForm.insurer.trim() && !claimForm.tpa.trim()) {
      setClaimError("Enter an insurer or TPA name.");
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
          ...(claimForm.tpa ? { tpa: claimForm.tpa } : {}),
          policyNumber: "",
        },
      });
      setClaimFormOpen(false);
      window.dispatchEvent(new CustomEvent("claims-updated"));
      await Promise.all([
        axiosClient.get<ClaimCase[]>("/claims").then(({ data }) => setClaims(data)).catch(() => undefined),
        axiosClient.get<StageCount[]>("/claims/summary/stages").then(({ data }) => setCounts(data)).catch(() => undefined),
        axiosClient.get<RegisteredPatient[]>("/patients").then(({ data }) => setRegisteredPatients(data)).catch(() => undefined),
        axiosClient.get<{ journeys: unknown[] }>("/claims/journeys").catch(() => undefined),
      ]);
    } catch {
      setClaimError("Unable to create the claim.");
    } finally {
      setClaimSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-2xl font-bold text-slate-900">Claims overview</h1><p className="mt-1 text-sm text-slate-500">Track cashless claims across the hospital workflow.</p></div>
        <button type="button" onClick={() => setRegistrationOpen(true)} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800"><Plus size={17} /> Register New Patient</button>
      </div>
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        {cards.map(({ title, value, icon: Icon }) => <article key={title} className="rounded-xl border border-slate-200 bg-white p-5"><div className="flex items-center justify-between"><p className="text-sm text-slate-500">{title}</p><Icon size={19} className="text-teal-700" /></div><p className="mt-3 text-3xl font-semibold">{value}</p></article>)}
      </div>
      <PatientClaimJourney onStartClaim={openStartClaim} />
      <section className="mt-7 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">Workflow stages</h2>
        <div className="mt-4 divide-y divide-slate-100">
          {workflowStages.map((stage) => (
            <Link key={stage} to={`/claims?stage=${encodeURIComponent(stage)}`} className="flex cursor-pointer justify-between rounded-lg px-3 py-2.5 text-sm transition hover:bg-teal-50 hover:text-teal-800">
              <span className="text-slate-600">{workflowLabels[stage]}</span>
              <span className="font-semibold">{counts.find((item) => item._id === stage)?.count ?? 0}</span>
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
            void Promise.all([
              axiosClient.get<ClaimCase[]>("/claims").then(({ data }) => setClaims(data)).catch(() => undefined),
              axiosClient.get<StageCount[]>("/claims/summary/stages").then(({ data }) => setCounts(data)).catch(() => undefined),
              axiosClient.get<RegisteredPatient[]>("/patients").then(({ data }) => setRegisteredPatients(data)).catch(() => undefined),
              axiosClient.get<{ journeys: unknown[] }>("/claims/journeys").catch(() => undefined),
            ]);
          }}
          wardOptions={wardOptions}
          insurerOptions={insurerOptions}
          tpaOptions={tpaOptions}
          tpaLabels={tpaLabels}
          diagnosisOptions={diagnosisOptions}
        />
      )}
      {claimFormOpen && claimForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !claimSubmitting) setClaimFormOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-label="Start a new claim" className="my-auto w-full max-w-3xl rounded-2xl bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
              <div>
                <h2 className="text-lg font-semibold">Start a new claim</h2>
                <p className="mt-1 text-sm text-slate-500">{claimForm.patientName} · {claimForm.patientId}</p>
              </div>
              <button type="button" disabled={claimSubmitting} onClick={() => setClaimFormOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <form onSubmit={(event) => { event.preventDefault(); void submitStartClaim(); }} className="max-h-[75vh] space-y-5 overflow-y-auto px-6 py-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium">Full Name *<input required value={claimForm.patientName} readOnly className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" /></label>
                <label className="text-sm font-medium">Patient ID / UHID (Aadhaar Number) *<input required value={claimForm.patientId} readOnly className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" /></label>
                <label className="text-sm font-medium">Date of Birth<input type="date" value={claimForm.dateOfBirth} readOnly className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" /></label>
                <label className="text-sm font-medium">Age<input type="number" value={claimForm.age} readOnly className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" /></label>
                <label className="text-sm font-medium">Gender<input value={claimForm.gender} readOnly className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" /></label>
                <label className="text-sm font-medium">ID Proof Type *<select required value={claimForm.idProofType} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, idProofType: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"><option value="">Select ID proof type</option>{idProofTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
                <label className="flex items-start gap-2 text-sm font-medium text-slate-700 sm:col-span-2"><input required type="checkbox" checked={claimForm.consentSigned} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, consentSigned: event.target.checked }))} className="mt-0.5 h-4 w-4 accent-teal-700" /><span>Patient consent has been signed <span className="text-red-600">*</span></span></label>
                <label className="text-sm font-medium sm:col-span-2">Residential Address<textarea value={claimForm.address} readOnly className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" /></label>
                <label className="text-sm font-medium">Admission Date *<input required type="date" value={claimForm.admissionDate} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, admissionDate: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
                <div><label htmlFor="dashboard-ward" className="text-sm font-medium">Ward / Department</label><SmartCombobox id="dashboard-ward" value={claimForm.wardDepartment} options={wardOptions} onChange={(value) => setClaimForm((previous) => previous && ({ ...previous, wardDepartment: value }))} placeholder="Choose or enter a ward" /></div>
                <div><label htmlFor="dashboard-insurer" className="text-sm font-medium">Insurer / TPA Name</label><SmartCombobox id="dashboard-insurer" value={claimForm.insurer} options={insurerOptions} optionLabels={tpaLabels} onChange={(value) => setClaimForm((previous) => previous && ({ ...previous, insurer: value }))} placeholder="Choose or enter insurer" /></div>
                <div><label htmlFor="dashboard-tpa" className="text-sm font-medium">TPA Name</label><SmartCombobox id="dashboard-tpa" value={claimForm.tpa} options={tpaOptions} optionLabels={tpaLabels} onChange={(value) => setClaimForm((previous) => previous && ({ ...previous, tpa: value }))} placeholder="Choose or enter TPA" /></div>
                <div className="sm:col-span-2"><label htmlFor="dashboard-diagnosis" className="text-sm font-medium">Provisional Diagnosis</label><SmartCombobox id="dashboard-diagnosis" value={claimForm.diagnosis} options={diagnosisOptions} onChange={(value) => setClaimForm((previous) => previous && ({ ...previous, diagnosis: value }))} placeholder="Choose or enter diagnosis" /></div>
                <label className="text-sm font-medium sm:col-span-2">Estimated Claim Amount *<input required type="number" min="0" step="0.01" value={claimForm.estimatedAmount} onChange={(event) => setClaimForm((previous) => previous && ({ ...previous, estimatedAmount: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
              </div>
              {claimError && <p className="text-sm text-red-600">{claimError}</p>}
              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button type="button" disabled={claimSubmitting} onClick={() => setClaimFormOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={claimSubmitting} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white">{claimSubmitting ? "Creating…" : "Create Patient Claim"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
