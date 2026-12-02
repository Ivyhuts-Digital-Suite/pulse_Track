import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { axiosClient } from "../api/axiosClient";
import { StageActionPanel } from "../components/workflow/StageActionPanel";
import { StageStepper } from "../components/workflow/StageStepper";
import { getStageData, stageFormConfig } from "../components/workflow/stageFormConfig";
import { DocumentVault } from "../components/documents/DocumentVault";
import { CaseChatbox } from "../components/chat/CaseChatbox";
import { AuditTimeline } from "../components/audit/AuditTimeline";
import { workflowLabels, workflowStages, type ClaimCase, type WorkflowStage } from "../types";

function formatLabel(value: string): string {
  return value.toLowerCase().split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function formatAmount(value: number | undefined): string {
  return value === undefined
    ? "Not recorded"
    : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
}

export function ClaimDetailPage() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const [claim, setClaim] = useState<ClaimCase | null>(null);
  const [error, setError] = useState("");
  const loadClaim = useCallback(async () => {
    try {
      const { data } = await axiosClient.get<ClaimCase>(`/claims/${id}`);
      setClaim(data);
      setError("");
    } catch {
      setError("Unable to load this claim.");
    }
  }, [id]);
  useEffect(() => { void loadClaim(); }, [loadClaim]);

  if (error) return <div><Link to="/claims" className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">← Back to Claims</Link><p className="mt-5 text-red-600">{error}</p></div>;
  if (!claim) return <p className="text-sm text-slate-500">Loading claim…</p>;

  const activeStageIndex = workflowStages.indexOf(claim.stage);
  const tabToStage: Record<string, WorkflowStage> = {
    registration: "01_REGISTER",
    clinical: "02_ASSESS_VERIFY",
    preauth: "03_PRE_AUTHORIZE",
    treatment: "04_TREAT_MONITOR",
    discharge: "05_DISCHARGE",
    submission: "06_SUBMIT_CLAIM",
    settlement: "07_SETTLE_CLOSE",
  };
  const selectedStage = tabToStage[searchParams.get("tab") ?? ""] ?? claim.stage;
  const claimNumber = `CLM-${new Date(claim.createdAt).getFullYear()}-${claim._id.slice(-6).toUpperCase()}`;
  const ageGender = [
    claim.patient.age !== undefined ? `${claim.patient.age} years` : undefined,
    claim.patient.gender ? formatLabel(claim.patient.gender) : undefined,
  ].filter(Boolean).join(" · ") || "Not recorded";
  const registeredData = claim.stageData?.register;
  const assessmentData = claim.stageData?.assessVerify;
  const diagnosis = claim.stageData?.discharge?.diagnosis ||
    claim.stageData?.treatMonitor?.diagnosis ||
    claim.stageData?.preAuthorize?.diagnosis ||
    assessmentData?.diagnosis ||
    claim.encounter.diagnosis ||
    "Not recorded";
  const insurer = assessmentData?.insurerName || registeredData?.insurerName || claim.policy.insurer ||
    registeredData?.tpaName || claim.policy.tpa;
  const tpa = assessmentData?.tpaName || registeredData?.tpaName || claim.policy.tpa ||
    registeredData?.insurerName || claim.policy.insurer;
  const insurerTpa = [...new Map([
    insurer,
    tpa,
  ].filter((value): value is string => Boolean(value?.trim()))
    .map((value) => [value.toLocaleLowerCase(), value])).values()].join(" / ") || "Not recorded";
  const policyNumber = assessmentData?.policyNumber || registeredData?.policyNumber || claim.policy.policyNumber;
  const approvedAmount = claim.stageData?.preAuthorize?.approvedAmount;
  const completedStageData = workflowStages
    .slice(0, activeStageIndex + (claim.isClosed ? 1 : 0))
    .map((stage) => ({ stage, data: getStageData(claim, stage) as Record<string, unknown> | undefined }))
    .filter(({ data }) => data && Object.values(data).some((value) => value !== undefined && value !== ""));

  return (
    <div>
      <Link to="/claims" className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">← Back to Claims</Link>
      <section className="my-5 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">{claim.patient.name}</h1>
          <span className="rounded-full bg-teal-50 px-3 py-1 text-sm font-semibold text-teal-800">{claimNumber}</span>
          <span className="text-sm text-slate-500">{workflowLabels[claim.stage]}{claim.isClosed ? " · Closed" : ""}</span>
        </div>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-slate-500">UHID</dt><dd className="mt-1 font-medium text-slate-800">{claim.patient.patientId || "Not recorded"}</dd></div>
          <div><dt className="text-slate-500">Age / Gender</dt><dd className="mt-1 font-medium text-slate-800">{ageGender}</dd></div>
          <div><dt className="text-slate-500">Ward</dt><dd className="mt-1 font-medium text-slate-800">{claim.encounter.wardDepartment || "Not recorded"}</dd></div>
          <div><dt className="text-slate-500">Insurer / TPA</dt><dd className="mt-1 font-medium text-slate-800">{insurerTpa}</dd></div>
          <div><dt className="text-slate-500">Policy number</dt><dd className="mt-1 font-medium text-slate-800">{policyNumber || "Not recorded"}</dd></div>
          <div><dt className="text-slate-500">Diagnosis</dt><dd className="mt-1 font-medium text-slate-800">{diagnosis}</dd></div>
          <div><dt className="text-slate-500">Approved amount</dt><dd className="mt-1 font-medium text-slate-800">{formatAmount(approvedAmount)}</dd></div>
        </dl>
      </section>
      <StageStepper currentStage={selectedStage} isClosed={claim.isClosed} />
      {completedStageData.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-3 text-lg font-semibold">Completed stage details</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {completedStageData.map(({ stage, data }) => {
              const config = stageFormConfig[stage as WorkflowStage];
              return (
                <article key={stage} className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="font-semibold text-slate-900">{config.label}</h3>
                  <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2">
                    {config.fields.map((field) => {
                      const value = data?.[field.key];
                      if (value === undefined || value === "") return null;
                      const displayValue = typeof value === "boolean"
                        ? value ? "Yes" : "No"
                        : field.kind === "date" && typeof value === "string"
                          ? new Date(value).toLocaleDateString()
                          : typeof value === "number"
                            ? value.toLocaleString()
                            : String(value);
                      return (
                        <div key={field.key} className={field.kind === "textarea" ? "sm:col-span-2" : ""}>
                          <dt className="text-xs font-medium text-slate-500">{field.label}</dt>
                          <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{displayValue}</dd>
                        </div>
                      );
                    })}
                  </dl>
                </article>
              );
            })}
          </div>
        </section>
      )}
      <div className="mt-6 grid gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <StageActionPanel claim={claim} selectedStage={selectedStage} onUpdated={() => void loadClaim()} />
          <DocumentVault caseId={claim._id} stage={claim.stage} documents={claim.documents ?? []} onChanged={() => void loadClaim()} />
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold">Encounter & policy</h2>
            <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
              <div><dt className="text-slate-500">Admission</dt><dd className="mt-1">{new Date(claim.encounter.admissionDate).toLocaleDateString()}</dd></div>
              <div><dt className="text-slate-500">Ward</dt><dd className="mt-1">{claim.encounter.wardDepartment || "Not recorded"}</dd></div>
              <div><dt className="text-slate-500">Diagnosis</dt><dd className="mt-1">{diagnosis}</dd></div>
              <div><dt className="text-slate-500">Insurer</dt><dd className="mt-1">{insurer || "Not recorded"}</dd></div>
              <div><dt className="text-slate-500">TPA</dt><dd className="mt-1">{tpa || "Not recorded"}</dd></div>
              <div><dt className="text-slate-500">Policy number</dt><dd className="mt-1">{policyNumber || "Not recorded"}</dd></div>
              <div><dt className="text-slate-500">Estimated claim amount</dt><dd className="mt-1">{formatAmount(claim.encounter.estimatedAmount)}</dd></div>
              <div><dt className="text-slate-500">Approved amount</dt><dd className="mt-1">{formatAmount(approvedAmount)}</dd></div>
            </dl>
          </section>
        </div>
        <div className="space-y-5"><CaseChatbox caseId={claim._id} /><AuditTimeline caseId={claim._id} /></div>
      </div>
    </div>
  );
}
