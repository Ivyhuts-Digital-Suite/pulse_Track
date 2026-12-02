import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Check, Eye, Plus, X } from "lucide-react";
import { axiosClient } from "../api/axiosClient";
import { SmartCombobox } from "../components/SmartCombobox";
import { RegisterPatientModal } from "../components/patients/RegisterPatientModal";
import { useAuth } from "../context/AuthContext";
import type { StaffAccount } from "../data/demoStaff";
import {
  getDiagnosisOptions,
  getPayerOptions,
  getTpaOptionLabels,
  getTpaOptions,
  getWardDepartmentOptions,
  idProofTypes,
  uniqueOptions,
} from "../data/claimOptions";
import { workflowLabels, workflowStages, type ClaimCase, type PatientClaimJourney, type WorkflowStage } from "../types";

type StageFilter = "ALL" | WorkflowStage;
const stageTabs: StageFilter[] = ["ALL", ...workflowStages];
const canCreateRoles = ["FRONT_DESK", "TPA_DESK", "ADMIN"];

interface NewClaimForm {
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

interface RegisteredPatient {
  _id: string;
  uhid: string;
  fullName: string;
  dateOfBirth?: string;
  address?: string;
  age?: number;
  gender?: string;
  createdAt?: string;
  verificationMethod?: "OCR" | "MANUAL";
}

const emptyForm: NewClaimForm = {
  patientName: "",
  patientId: "",
  dateOfBirth: "",
  age: "",
  gender: "",
  address: "",
  idProofType: "",
  consentSigned: false,
  admissionDate: new Date().toISOString().slice(0, 10),
  wardDepartment: "",
  insurer: "",
  tpa: "",
  diagnosis: "",
  estimatedAmount: "",
};

function formatCurrency(amount: number | null): string {
  if (amount === null) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

function isCompletedClaim(claim: ClaimCase): boolean {
  return claim.isClosed;
}

function formatPatientGender(gender?: string): string {
  if (gender === "MALE") return "Male";
  if (gender === "FEMALE") return "Female";
  if (gender === "OTHER") return "Other";
  return "";
}

function CompletedJourneyModal({
  journey,
  onClose,
}: {
  journey: PatientClaimJourney;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section role="dialog" aria-modal="true" aria-labelledby="completed-journey-title" className="my-auto w-full max-w-5xl rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <h2 id="completed-journey-title" className="text-lg font-semibold">Completed claim journey</h2>
            <p className="mt-1 text-sm text-slate-500">{journey.claimNumber} · {journey.patientName} · {journey.uhid || "UHID not recorded"}</p>
          </div>
          <button type="button" aria-label="Close journey" onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="p-6">
          <p className="mb-4 text-sm text-slate-600">{journey.diagnosis} · {journey.insurerTpa}</p>
          <div className="overflow-x-auto pb-3">
            <ol aria-label={`Completed journey for ${journey.patientName}`} className="flex min-w-max items-start pt-1">
              {journey.steps.map((step, index) => (
                <li key={step.key} className="relative w-44 shrink-0 pr-6">
                  {index < journey.steps.length - 1 && <span className="absolute left-7 top-3 h-0.5 w-[calc(100%-1rem)] bg-teal-500" aria-hidden="true" />}
                  <span className="relative z-10 flex h-7 w-7 items-center justify-center rounded-full bg-teal-700 text-white ring-4 ring-white"><Check size={15} /></span>
                  <p className="mt-3 text-xs font-semibold leading-4 text-slate-800">{step.label}</p>
                  {step.meta && <p className="mt-1 max-w-40 whitespace-normal text-[11px] leading-4 text-slate-500">{step.meta}</p>}
                </li>
              ))}
            </ol>
          </div>
          <div className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-3">
            <p><span className="text-slate-500">Claimed:</span> <strong>{formatCurrency(journey.claimedAmount)}</strong></p>
            <p><span className="text-slate-500">Settled:</span> <strong>{formatCurrency(journey.settledAmount)}</strong></p>
            <p><span className="text-slate-500">UTR:</span> <strong>{journey.utrReference ?? "—"}</strong></p>
          </div>
        </div>
      </section>
    </div>
  );
}

export function ClaimsListPage() {
  const { user } = useAuth();
  const [claims, setClaims] = useState<ClaimCase[]>([]);
  const [activeStaff, setActiveStaff] = useState<StaffAccount[]>([]);
  const [activeStaffError, setActiveStaffError] = useState("");
  const [filter, setFilter] = useState("");
  const [insurerFilter, setInsurerFilter] = useState("");
  const [error, setError] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isPatientRegistrationOpen, setIsPatientRegistrationOpen] = useState(false);
  const [registeredPatients, setRegisteredPatients] = useState<RegisteredPatient[]>([]);
  const [registeredPatientFilter, setRegisteredPatientFilter] = useState("");
  const [patientsLoading, setPatientsLoading] = useState(true);
  const [patientsError, setPatientsError] = useState("");
  const [patientSelection, setPatientSelection] = useState("");
  const [selectedPatientRecordId, setSelectedPatientRecordId] = useState("");
  const [form, setForm] = useState<NewClaimForm>(emptyForm);
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successToast, setSuccessToast] = useState("");
  const [completedClaims, setCompletedClaims] = useState<PatientClaimJourney[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [selectedJourney, setSelectedJourney] = useState<PatientClaimJourney | null>(null);
  const canCreate = Boolean(user && canCreateRoles.includes(user.role));
  const requestedStage = searchParams.get("stage");
  const requestedPatientId = searchParams.get("startPatient");
  const isCompletedView = searchParams.get("status") === "completed";
  const stageFilter: StageFilter = workflowStages.find((stage) => stage === requestedStage) ?? "ALL";

  async function refreshActiveStaff(): Promise<void> {
    try {
      const { data } = await axiosClient.get<StaffAccount[]>("/users/active");
      setActiveStaff(data);
      setActiveStaffError("");
    } catch {
      setActiveStaffError("Unable to load current staff departments. Standard options and custom entry remain available.");
    }
  }

  async function refreshClaims(): Promise<void> {
    try {
      const { data } = await axiosClient.get<ClaimCase[]>("/claims");
      setClaims(data);
      setError("");
    } catch {
      setError("Unable to load claims.");
    }
  }

  async function refreshPatients(): Promise<void> {
    setPatientsLoading(true);
    try {
      const { data } = await axiosClient.get<RegisteredPatient[]>("/patients");
      setRegisteredPatients(data);
      setPatientsError("");
    } catch {
      setPatientsError("Unable to load registered patients.");
    } finally {
      setPatientsLoading(false);
    }
  }

  const departmentOptions = useMemo(() => getWardDepartmentOptions(activeStaff), [activeStaff]);
  const tpaOptions = useMemo(() => getTpaOptions(activeStaff, claims), [activeStaff, claims]);
  const insurerOptions = useMemo(() => getPayerOptions(activeStaff, claims), [activeStaff, claims]);
  const insurerTpaOptions = useMemo(
    () => uniqueOptions([...insurerOptions, ...tpaOptions]),
    [insurerOptions, tpaOptions],
  );
  const diagnosisOptions = useMemo(() => getDiagnosisOptions(claims), [claims]);
  const tpaOptionLabels = useMemo(() => getTpaOptionLabels(activeStaff), [activeStaff]);

  useEffect(() => {
    void refreshClaims();
    void refreshPatients();
    void refreshActiveStaff();
  }, [isCompletedView]);

  useEffect(() => {
    if (!isCompletedView) return;
    let active = true;
    setHistoryLoading(true);
    setHistoryError("");
    axiosClient.get<PatientClaimJourney[]>("/dashboard/journey", { params: { status: "completed" } })
      .then(({ data }) => {
        if (active) setCompletedClaims(data);
      })
      .catch(() => {
        if (active) setHistoryError("Unable to load completed claims.");
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => { active = false; };
  }, [isCompletedView]);

  useEffect(() => {
    if (!successToast) return;
    const timer = window.setTimeout(() => setSuccessToast(""), 4000);
    return () => window.clearTimeout(timer);
  }, [successToast]);

  const filtered = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return claims.filter((claim) => {
      if (isCompletedClaim(claim)) return false;
      const matchesSearch = !query || [
        claim.patient.name,
        claim.patient.patientId ?? "",
        claim.policy.policyNumber ?? "",
        claim.policy.insurer ?? "",
        claim.policy.tpa ?? "",
        claim.stageData?.register?.insurerName ?? "",
        claim.stageData?.register?.tpaName ?? "",
        claim.stageData?.assessVerify?.insurerName ?? "",
        claim.stageData?.assessVerify?.tpaName ?? "",
        claim.encounter.diagnosis ?? "",
        claim.stageData?.assessVerify?.diagnosis ?? "",
        claim.stageData?.preAuthorize?.diagnosis ?? "",
        claim.stageData?.treatMonitor?.diagnosis ?? "",
        workflowLabels[claim.stage],
      ].some((value) => value.toLowerCase().includes(query));
      const matchesStage = stageFilter === "ALL" || claim.stage === stageFilter;
      const selectedInsurer = insurerFilter.trim().toLocaleLowerCase();
      const matchesInsurer = !selectedInsurer || [
        claim.policy.insurer ?? "",
        claim.policy.tpa ?? "",
        claim.stageData?.register?.insurerName ?? "",
        claim.stageData?.register?.tpaName ?? "",
        claim.stageData?.assessVerify?.insurerName ?? "",
        claim.stageData?.assessVerify?.tpaName ?? "",
      ].some((value) => value.toLocaleLowerCase().includes(selectedInsurer));
      return matchesSearch && matchesStage && matchesInsurer;
    });
  }, [claims, filter, insurerFilter, stageFilter]);

  const filteredCompleted = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const insurerQuery = insurerFilter.trim().toLocaleLowerCase();
    return completedClaims.filter((claim) => {
      const matchesSearch = [
        claim.claimNumber,
        claim.patientName,
        claim.uhid,
        claim.insurerTpa,
        claim.diagnosis,
      ].some((value) => value.toLowerCase().includes(query));
      const matchesInsurer = !insurerQuery || claim.insurerTpa.toLocaleLowerCase().includes(insurerQuery);
      return matchesSearch && matchesInsurer;
    });
  }, [completedClaims, filter, insurerFilter]);

  function chooseStage(stage: StageFilter): void {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("status");
    if (stage === "ALL") nextParams.delete("stage");
    else nextParams.set("stage", stage);
    setSearchParams(nextParams, { replace: true });
  }

  function chooseView(completed: boolean): void {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("stage");
    if (completed) nextParams.set("status", "completed");
    else nextParams.delete("status");
    setSearchParams(nextParams, { replace: true });
  }

  function updateForm<Field extends keyof NewClaimForm>(field: Field, value: NewClaimForm[Field]): void {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function updatePatientSelection(value: string): void {
    setPatientSelection(value);
    const selectedPatient = registeredPatients.find((patient) => `${patient.fullName} · ${patient.uhid}` === value);
    if (!selectedPatient) {
      setSelectedPatientRecordId("");
      setForm((previous) => ({
        ...previous,
        patientName: value,
        patientId: "",
        dateOfBirth: "",
        age: "",
        gender: "",
        address: "",
        idProofType: "",
        consentSigned: false,
      }));
      return;
    }
    setSelectedPatientRecordId(selectedPatient._id);
    setForm((previous) => ({
      ...previous,
      patientName: selectedPatient.fullName,
      patientId: selectedPatient.uhid,
      dateOfBirth: selectedPatient.dateOfBirth ? selectedPatient.dateOfBirth.slice(0, 10) : "",
      age: selectedPatient.age === undefined ? "" : String(selectedPatient.age),
      gender: selectedPatient.gender ?? "",
      address: selectedPatient.address ?? "",
      idProofType: "",
      consentSigned: false,
    }));
  }

  async function submitNewClaim(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFormError("");
    if (!form.insurer.trim() && !form.tpa.trim()) {
      setFormError("Enter an insurer or TPA name to create the claim.");
      return;
    }
    setIsSubmitting(true);

    const payload = {
      ...(selectedPatientRecordId ? { patientRecordId: selectedPatientRecordId } : {}),
      registration: { consentSigned: form.consentSigned, idProofType: form.idProofType },
      patient: {
        name: form.patientName.trim(),
        patientId: form.patientId.trim(),
        ...(form.dateOfBirth ? { dateOfBirth: form.dateOfBirth } : {}),
        ...(form.address.trim() ? { address: form.address.trim() } : {}),
        ...(form.age ? { age: Number(form.age) } : {}),
        ...(form.gender ? { gender: form.gender } : {}),
      },
      encounter: {
        admissionDate: form.admissionDate,
        wardDepartment: form.wardDepartment.trim(),
        diagnosis: form.diagnosis.trim(),
        estimatedAmount: Number(form.estimatedAmount),
      },
      policy: {
        ...(form.insurer.trim() ? { insurer: form.insurer.trim() } : {}),
        ...(form.tpa.trim() ? { tpa: form.tpa.trim() } : {}),
        policyNumber: "",
      },
    };

    try {
      await axiosClient.post<ClaimCase>("/claims", payload);
      setIsCreateOpen(false);
      setForm(emptyForm);
      setSuccessToast("Claim created successfully.");
      window.dispatchEvent(new CustomEvent("claims-updated"));
      await refreshClaims();
    } catch {
      setFormError("Unable to create the claim. Check the details and try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  function openCreateForm(): void {
    setForm(emptyForm);
    setFormError("");
    void refreshClaims();
    void refreshActiveStaff();
    setIsPatientRegistrationOpen(true);
  }

  function openExistingPatientClaimForm(): void {
    setForm(emptyForm);
    setPatientSelection("");
    setSelectedPatientRecordId("");
    setFormError("");
    void refreshClaims();
    void refreshActiveStaff();
    setIsCreateOpen(true);
  }

  function openClaimForRegisteredPatient(patient: RegisteredPatient): void {
    setPatientSelection(`${patient.fullName} · ${patient.uhid}`);
    setSelectedPatientRecordId(patient._id);
    setForm({
      ...emptyForm,
      admissionDate: new Date().toISOString().slice(0, 10),
      patientName: patient.fullName,
      patientId: patient.uhid,
      dateOfBirth: patient.dateOfBirth ? patient.dateOfBirth.slice(0, 10) : "",
      age: patient.age === undefined ? "" : String(patient.age),
      gender: patient.gender ?? "",
      address: patient.address ?? "",
    });
    setFormError("");
    setIsCreateOpen(true);
    void refreshClaims();
    void refreshActiveStaff();
  }

  useEffect(() => {
    if (!requestedPatientId || patientsLoading || patientsError) return;
    const patient = registeredPatients.find((item) => item._id === requestedPatientId);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("startPatient");
    setSearchParams(nextParams, { replace: true });
    if (!canCreate) {
      setError("Only Front Desk, TPA Desk and Admin staff can start a claim.");
      return;
    }
    if (!patient) {
      setError("The registered patient could not be found.");
      return;
    }
    setError("");
    openClaimForRegisteredPatient(patient);
  }, [canCreate, patientsError, patientsLoading, registeredPatients, requestedPatientId, searchParams, setSearchParams]);

  const registeredPatientOptions = useMemo(
    () => registeredPatients.map((patient) => `${patient.fullName} · ${patient.uhid}`),
    [registeredPatients],
  );
  const filteredRegisteredPatients = useMemo(() => {
    const query = registeredPatientFilter.trim().toLocaleLowerCase();
    return registeredPatients.filter((patient) =>
      !query || `${patient.fullName} ${patient.uhid}`.toLocaleLowerCase().includes(query),
    );
  }, [registeredPatientFilter, registeredPatients]);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-2xl font-bold">Claims</h1><p className="mt-1 text-sm text-slate-500">Claims accessible within your hospital tenant.</p></div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto sm:items-center">
          <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Search patient, policy, insurer, diagnosis, stage" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-80" />
          <label className="sr-only" htmlFor="claim-insurer-filter">Filter by insurer or TPA</label>
          <SmartCombobox
            id="claim-insurer-filter"
            value={insurerFilter}
            options={insurerTpaOptions}
            onChange={setInsurerFilter}
            placeholder="Filter insurer / TPA"
            menuHeading="Insurers and TPAs"
            optionLabels={tpaOptionLabels}
            className="w-full sm:w-56"
          />
          {canCreate && (
            <button type="button" onClick={() => void openExistingPatientClaimForm()} className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"><Plus size={17} /> Start New Claim</button>
          )}
        </div>
      </div>

      {!isCompletedView && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="registered-patients-heading">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="registered-patients-heading" className="font-semibold text-slate-900">Registered Patients (Ready for Claim)</h2>
              <p className="mt-1 text-xs text-slate-500">{registeredPatients.length} registered patient{registeredPatients.length === 1 ? "" : "s"}</p>
            </div>
            {registeredPatients.length > 1 && (
              <input
                type="search"
                value={registeredPatientFilter}
                onChange={(event) => setRegisteredPatientFilter(event.target.value)}
                placeholder="Search name or UHID"
                aria-label="Search registered patients"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-64"
              />
            )}
          </div>
          {patientsError && <p role="alert" className="mb-3 text-sm text-red-600">{patientsError}</p>}
          {patientsLoading ? (
            <p className="py-3 text-sm text-slate-500">Loading registered patients…</p>
          ) : patientsError ? null : filteredRegisteredPatients.length === 0 ? (
            <p className="py-3 text-sm text-slate-500">{registeredPatients.length ? "No patients match your search." : "No registered patients yet."}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead className="border-b border-slate-100 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Patient</th>
                    <th className="px-3 py-2.5">UHID</th>
                    <th className="px-3 py-2.5">Age / Gender</th>
                    <th className="px-3 py-2.5">Registered</th>
                    <th className="px-3 py-2.5">Verification</th>
                    {canCreate && <th className="px-3 py-2.5">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRegisteredPatients.map((patient) => (
                    <tr key={patient._id} className="hover:bg-slate-50">
                      <td className="px-3 py-3 font-medium text-slate-800">{patient.fullName}</td>
                      <td className="px-3 py-3 text-slate-600">{patient.uhid}</td>
                      <td className="px-3 py-3 text-slate-600">
                        {[patient.age !== undefined ? `${patient.age} years` : "", formatPatientGender(patient.gender)].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td className="px-3 py-3 text-slate-600">{patient.createdAt ? new Date(patient.createdAt).toLocaleDateString() : "—"}</td>
                      <td className="px-3 py-3">
                        <span className={`rounded-full px-2 py-1 text-[11px] font-medium ${
                          patient.verificationMethod === "OCR" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                        }`}>
                          {patient.verificationMethod === "OCR" ? "Aadhaar Verified (OCR)" : "Manual / not OCR verified"}
                        </span>
                      </td>
                      {canCreate && (
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => openClaimForRegisteredPatient(patient)}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-800"
                          >
                            <Plus size={14} /> Start New Claim
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <div className="mb-5 flex gap-2 border-b border-slate-200" aria-label="Claim status views">
        {[{ label: "Active", completed: false }, { label: "Completed", completed: true }].map(({ label, completed }) => (
          <button key={label} type="button" onClick={() => chooseView(completed)} aria-pressed={isCompletedView === completed} className={`border-b-2 px-4 py-3 text-sm font-medium ${isCompletedView === completed ? "border-teal-700 text-teal-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            {label}
          </button>
        ))}
      </div>

      {error && !isCompletedView && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}
      {!isCompletedView ? (
        <>
          <div className="mb-5 flex gap-2 overflow-x-auto pb-2" aria-label="Filter claims by workflow stage">
            {stageTabs.map((stage) => {
              const label = stage === "ALL" ? "All active stages" : workflowLabels[stage];
              return (
                <button
                  key={stage}
                  type="button"
                  onClick={() => chooseStage(stage)}
                  aria-pressed={stageFilter === stage}
                  className={`shrink-0 rounded-full px-3 py-2 text-xs font-medium ${stageFilter === stage ? "bg-teal-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr><th className="px-5 py-3">Patient</th><th className="px-5 py-3">Patient ID</th><th className="px-5 py-3">Insurer / TPA</th><th className="px-5 py-3">Admission</th><th className="px-5 py-3">Stage</th><th className="px-5 py-3">Action</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((claim) => (
              <tr key={claim._id} className="hover:bg-slate-50">
                <td className="px-5 py-4 font-medium">{claim.patient.name}</td>
                <td className="px-5 py-4 text-slate-600">{claim.patient.patientId ?? "—"}</td>
                <td className="px-5 py-4 text-slate-600">{uniqueOptions([claim.policy.insurer, claim.policy.tpa]).join(" / ") || "—"}</td>
                <td className="px-5 py-4 text-slate-600">{new Date(claim.encounter.admissionDate).toLocaleDateString()}</td>
                <td className="px-5 py-4"><span className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800">{workflowLabels[claim.stage]}</span></td>
                <td className="px-5 py-4">
                  <Link
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-teal-600 bg-teal-50/40 px-3 py-1.5 text-xs font-medium text-teal-700 transition hover:bg-teal-600 hover:text-white"
                    to={`/claims/${claim._id}`}
                  >
                    Open Claim <span aria-hidden="true">→</span>
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!error && filtered.length === 0 && (
          <div className="p-6 text-center">
            <p className="text-sm text-slate-500">{claims.length === 0 ? "No claims yet." : "No claims match these filters."}</p>
            {claims.length === 0 && canCreate && <button type="button" onClick={() => void openExistingPatientClaimForm()} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"><Plus size={17} /> Start New Claim</button>}
          </div>
        )}
          </div>
        </>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          {historyError && <p role="alert" className="p-4 text-sm text-red-600">{historyError}</p>}
          <table className="w-full min-w-[1120px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr><th className="px-4 py-3">Claim ID</th><th className="px-4 py-3">Patient / UHID</th><th className="px-4 py-3">Insurer / TPA</th><th className="px-4 py-3">Diagnosis</th><th className="px-4 py-3">Claimed</th><th className="px-4 py-3">Settled</th><th className="px-4 py-3">UTR</th><th className="px-4 py-3">Closed</th><th className="px-4 py-3">Journey</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCompleted.map((journey) => (
                <tr key={journey.claimId} className="hover:bg-slate-50">
                  <td className="px-4 py-4">
                    <Link
                      to={`/claims/${journey.claimId}`}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-teal-600 bg-teal-50/40 px-3 py-1.5 text-xs font-medium text-teal-700 transition hover:bg-teal-600 hover:text-white"
                    >
                      {journey.claimNumber} <span aria-hidden="true">→</span>
                    </Link>
                  </td>
                  <td className="px-4 py-4"><span className="block font-medium">{journey.patientName}</span><span className="text-xs text-slate-500">{journey.uhid || "UHID not recorded"}</span></td>
                  <td className="px-4 py-4 text-slate-600">{journey.insurerTpa}</td>
                  <td className="max-w-56 px-4 py-4 text-slate-600">{journey.diagnosis}</td>
                  <td className="whitespace-nowrap px-4 py-4 text-slate-600">{formatCurrency(journey.claimedAmount)}</td>
                  <td className="whitespace-nowrap px-4 py-4 font-medium text-slate-800">{formatCurrency(journey.settledAmount)}</td>
                  <td className="px-4 py-4 text-slate-600">{journey.utrReference ?? "—"}</td>
                  <td className="whitespace-nowrap px-4 py-4 text-slate-600">{journey.closedAt ? new Date(journey.closedAt).toLocaleDateString() : "—"}</td>
                  <td className="px-4 py-4">
                    <button
                      type="button"
                      onClick={() => setSelectedJourney(journey)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-teal-600 bg-teal-50/40 px-3 py-1.5 text-xs font-medium text-teal-700 transition hover:bg-teal-600 hover:text-white"
                    >
                      <Eye size={14} /> View Completed Journey <span aria-hidden="true">→</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {historyLoading && <p className="p-6 text-center text-sm text-slate-500">Loading completed claims…</p>}
          {!historyLoading && !historyError && filteredCompleted.length === 0 && <p className="p-6 text-center text-sm text-slate-500">{completedClaims.length === 0 ? "No completed claims yet." : "No completed claims match your search."}</p>}
        </div>
      )}

      {successToast && <div role="status" className="fixed right-5 top-5 z-50 rounded-lg bg-emerald-700 px-4 py-3 text-sm font-medium text-white shadow-lg">{successToast}</div>}

      {selectedJourney && <CompletedJourneyModal journey={selectedJourney} onClose={() => setSelectedJourney(null)} />}

      {isPatientRegistrationOpen && (
        <RegisterPatientModal
          onClose={() => {
            setIsPatientRegistrationOpen(false);
            void refreshPatients();
          }}
          onRegistered={async () => {
            setSuccessToast("Patient registered successfully.");
            window.dispatchEvent(new CustomEvent("claims-updated"));
            await refreshClaims();
            await refreshPatients();
          }}
          wardOptions={departmentOptions}
          insurerOptions={insurerOptions}
          tpaOptions={tpaOptions}
          tpaLabels={tpaOptionLabels}
          diagnosisOptions={diagnosisOptions}
        />
      )}

      {isCreateOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !isSubmitting) setIsCreateOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="create-claim-title" className="my-auto w-full max-w-3xl rounded-2xl bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
              <div><h2 id="create-claim-title" className="text-lg font-semibold">Start a new claim</h2><p className="mt-1 text-sm text-slate-500">Select a registered patient or enter patient details to start the workflow.</p></div>
              <button type="button" aria-label="Close dialog" disabled={isSubmitting} onClick={() => setIsCreateOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <form onSubmit={(event) => void submitNewClaim(event)} className="max-h-[75vh] space-y-5 overflow-y-auto px-6 py-5">
              <div>
                <h3 className="mb-3 text-sm font-semibold text-slate-800">Patient details</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="existing-patient-select" className="text-sm font-medium text-slate-700">Registered patient or new name <span className="text-red-600">*</span></label>
                    <SmartCombobox
                      id="existing-patient-select"
                      required
                      value={patientSelection}
                      options={registeredPatientOptions}
                      onChange={updatePatientSelection}
                      placeholder="Select an existing patient or enter a name"
                      menuHeading="Registered patients"
                    />
                    <p className="mt-1 text-xs text-slate-500">
                      Need to register a new patient first?{" "}
                      <button
                        type="button"
                        onClick={() => {
                          setIsCreateOpen(false);
                          openCreateForm();
                        }}
                        className="font-medium text-teal-700 underline-offset-2 hover:underline"
                      >
                        Register patient
                      </button>
                    </p>
                  </div>
                  <label className="text-sm font-medium text-slate-700">Patient ID / UHID <span className="text-red-600">*</span><input required maxLength={80} value={form.patientId} onChange={(event) => updateForm("patientId", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
                  <label className="text-sm font-medium text-slate-700">Date of Birth<input type="date" value={form.dateOfBirth} onChange={(event) => updateForm("dateOfBirth", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
                  <label className="text-sm font-medium text-slate-700">Age<input type="number" min="0" max="130" step="1" value={form.age} onChange={(event) => updateForm("age", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
                  <label className="text-sm font-medium text-slate-700">Gender<select value={form.gender} onChange={(event) => updateForm("gender", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"><option value="">Select gender</option><option value="FEMALE">Female</option><option value="MALE">Male</option><option value="OTHER">Other</option><option value="PREFER_NOT_TO_SAY">Prefer not to say</option></select></label>
                  <label className="text-sm font-medium text-slate-700 sm:col-span-2">Residential Address<textarea value={form.address} onChange={(event) => updateForm("address", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
                  <label className="text-sm font-medium text-slate-700 sm:col-span-2">ID Proof Type <span className="text-red-600">*</span><select required value={form.idProofType} onChange={(event) => updateForm("idProofType", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"><option value="">Select ID proof type</option>{idProofTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
                  <label className="flex items-start gap-2 text-sm font-medium text-slate-700 sm:col-span-2"><input required type="checkbox" checked={form.consentSigned} onChange={(event) => updateForm("consentSigned", event.target.checked)} className="mt-0.5 h-4 w-4 accent-teal-700" /><span>Patient consent has been signed <span className="text-red-600">*</span></span></label>
                </div>
              </div>

              <div>
                <h3 className="mb-3 text-sm font-semibold text-slate-800">Admission and insurance</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-medium text-slate-700">Admission date <span className="text-red-600">*</span><input required type="date" value={form.admissionDate} onChange={(event) => updateForm("admissionDate", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
                  <div>
                    <label htmlFor="ward-department" className="block text-sm font-medium text-slate-700">Ward / department</label>
                    <SmartCombobox
                      id="ward-department"
                      value={form.wardDepartment}
                      options={departmentOptions}
                      onChange={(value) => updateForm("wardDepartment", value)}
                      placeholder="Choose or enter a ward / department"
                      menuHeading="Hospital wards and staff departments"
                    />
                    {activeStaffError && <p className="mt-2 text-xs text-amber-700">{activeStaffError}</p>}
                  </div>
                  <div>
                    <label htmlFor="claim-insurer" className="block text-sm font-medium text-slate-700">
                      Insurer name
                    </label>
                    <SmartCombobox
                      id="claim-insurer"
                      value={form.insurer}
                      options={insurerOptions}
                      onChange={(value) => updateForm("insurer", value)}
                      optionLabels={tpaOptionLabels}
                      placeholder="Choose or enter an insurer"
                      menuHeading="Known insurers (or type custom)"
                    />
                  </div>
                  <div>
                    <label htmlFor="claim-tpa" className="block text-sm font-medium text-slate-700">TPA name</label>
                    <SmartCombobox
                      id="claim-tpa"
                      value={form.tpa}
                      options={tpaOptions}
                      onChange={(value) => updateForm("tpa", value)}
                      optionLabels={tpaOptionLabels}
                      placeholder="Choose or enter a TPA"
                      menuHeading="Active TPA staff and recorded TPAs"
                    />
                  </div>
                  <p className="text-xs text-slate-500 sm:col-span-2">Enter an insurer or a TPA name; both may be provided when known.</p>
                  <div className="sm:col-span-2">
                    <label className="block text-sm font-medium text-slate-700" htmlFor="provisional-diagnosis">Provisional diagnosis</label>
                    <SmartCombobox
                      id="provisional-diagnosis"
                      value={form.diagnosis}
                      options={diagnosisOptions}
                      onChange={(value) => updateForm("diagnosis", value)}
                      menuHeading="Sample presets (or type custom)"
                      placeholder="Choose or enter a diagnosis"
                    />
                  </div>
                  <label className="text-sm font-medium text-slate-700 sm:col-span-2">Estimated claim amount <span className="text-red-600">*</span><input required type="number" min="0" step="0.01" value={form.estimatedAmount} onChange={(event) => updateForm("estimatedAmount", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
                </div>
              </div>
              {formError && <p role="alert" className="text-sm text-red-600">{formError}</p>}
              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button type="button" disabled={isSubmitting} onClick={() => setIsCreateOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={isSubmitting} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:bg-slate-400">{isSubmitting ? "Creating Patient Claim…" : "Create Patient Claim"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
