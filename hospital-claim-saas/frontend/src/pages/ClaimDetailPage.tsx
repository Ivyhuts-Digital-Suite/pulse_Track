import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { axiosClient } from "../api/axiosClient";
import { DocumentPreview, journeyPreviewItems } from "../components/journey/DocumentPreview";
import { JourneyPath } from "../components/journey/JourneyPath";
import { StageDetailModal } from "../components/journey/StageDetailModal";
import { formatAmount as formatMoney } from "../components/journey/ui";
import { getStageData, stageFormConfig } from "../components/workflow/stageFormConfig";
import { CaseChatbox } from "../components/chat/CaseChatbox";
import { AuditTimeline } from "../components/audit/AuditTimeline";
import { workflowStages, type ClaimCase, type WorkflowStage } from "../types";
import { fileKindLabels, stageNumbers, stageShortTitles, type JourneyDetail, type StageNumber } from "../types/journey";

function formatLabel(value: string): string {
  return value.toLowerCase().split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function formatAmount(value: number | undefined): string {
  return value === undefined
    ? "Not recorded"
    : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
}

/** Claims made before there was one "Insurer / TPA" field can hold two names. Both are shown when they differ. */
function joinNames(...names: unknown[]): string {
  const present = names.filter((name): name is string => typeof name === "string" && Boolean(name.trim()));
  return [...new Map(present.map((name) => [name.trim().toLocaleLowerCase(), name.trim()])).values()].join(" / ");
}

export function ClaimDetailPage() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const [claim, setClaim] = useState<ClaimCase | null>(null);
  const [journey, setJourney] = useState<JourneyDetail | null>(null);
  const [openStage, setOpenStage] = useState<StageNumber | null>(() => stageNumbers.find((stage) => String(stage) === searchParams.get("stage")) ?? null);
  const [version, setVersion] = useState(0);
  const [previewId, setPreviewId] = useState("");
  const [error, setError] = useState("");
  const loadClaim = useCallback(async () => {
    try {
      const { data } = await axiosClient.get<ClaimCase>(`/claims/${id}`);
      const journeyResponse = await axiosClient.get<JourneyDetail>(`/journeys/by-claim/${id}`);
      setClaim(data);
      setJourney(journeyResponse.data);
      setVersion((previous) => previous + 1);
      setError("");
    } catch {
      setError("Unable to load this claim.");
    }
  }, [id]);
  useEffect(() => {
    void loadClaim();
    const onUpdated = () => void loadClaim();
    window.addEventListener("claims-updated", onUpdated);
    return () => window.removeEventListener("claims-updated", onUpdated);
  }, [loadClaim]);

  if (error) return <div><Link to="/claims" className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">← Back to Claims</Link><p className="mt-5 text-red-600">{error}</p></div>;
  if (!claim || !journey) return <p className="text-sm text-slate-500">Loading claim…</p>;

  const activeStageIndex = workflowStages.indexOf(claim.stage);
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
  const insurerTpa = joinNames(
    assessmentData?.insurerName || registeredData?.insurerName || claim.policy.insurer,
    assessmentData?.tpaName || registeredData?.tpaName || claim.policy.tpa,
  ) || "Not recorded";
  const policyNumber = assessmentData?.policyNumber || registeredData?.policyNumber || claim.policy.policyNumber;
  const approvedAmount = journey.approvedAmount ?? claim.stageData?.preAuthorize?.approvedAmount;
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
          <span className="text-sm text-slate-500">{journey.closed ? journey.stages[5].label : `${stageShortTitles[journey.currentStage]} · ${journey.task}`}</span>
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
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Claim journey</h2>
          <button type="button" onClick={() => setOpenStage(journey.currentStage)} className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800">Open current stage</button>
        </div>
        <JourneyPath stages={journey.stages} currentStage={journey.currentStage} closed={journey.closed} onSelect={setOpenStage} />
        {journey.claimedAmount !== null && (
          <p className="mt-3 text-xs text-slate-500">Claimed {formatMoney(journey.claimedAmount)} · Insurer paid {formatMoney(journey.settledAmount)} · Patient balance {formatMoney(journey.patientBalance)}</p>
        )}
      </section>
      {completedStageData.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-3 text-lg font-semibold">Claim record</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {completedStageData.map(({ stage, data }) => {
              const config = stageFormConfig[stage as WorkflowStage];
              return (
                <article key={stage} className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="font-semibold text-slate-900">{config.label}</h3>
                  <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2">
                    {config.fields.map((field) => {
                      const value = field.key === "insurerName" ? joinNames(data?.insurerName, data?.tpaName) : data?.[field.key];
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
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold">Documents ({journey.files.length})</h2>
            {journey.files.length === 0 ? <p className="mt-3 text-sm text-slate-500">No documents yet. Add them from a journey stage.</p> : (
              <ul className="mt-3 divide-y divide-slate-100">
                {journey.files.map((file) => (
                  <li key={file._id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="break-all text-sm font-medium text-slate-800">{file.originalName}</p>
                      <p className="text-xs text-slate-500">{fileKindLabels[file.kind]} · {stageShortTitles[file.stage]} · {file.source === "EMAIL" ? "Received via Gmail" : "Uploaded by Operator"}{file.storage === "DRIVE" ? " · Google Drive" : ""}{file.verified ? " · Verified" : ""}</p>
                    </div>
                    <button type="button" onClick={() => setPreviewId(file._id)} aria-label={`Preview ${file.originalName}`} className="shrink-0 rounded-md border border-teal-600 bg-teal-50/40 px-3 py-1.5 text-xs font-medium text-teal-700 hover:bg-teal-600 hover:text-white">Preview</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold">Encounter & policy</h2>
            <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
              <div><dt className="text-slate-500">Admission</dt><dd className="mt-1">{new Date(claim.encounter.admissionDate).toLocaleDateString()}</dd></div>
              <div><dt className="text-slate-500">Ward</dt><dd className="mt-1">{claim.encounter.wardDepartment || "Not recorded"}</dd></div>
              <div><dt className="text-slate-500">Diagnosis</dt><dd className="mt-1">{diagnosis}</dd></div>
              <div><dt className="text-slate-500">Insurer / TPA</dt><dd className="mt-1">{insurerTpa}</dd></div>
              <div><dt className="text-slate-500">Policy number</dt><dd className="mt-1">{policyNumber || "Not recorded"}</dd></div>
              <div><dt className="text-slate-500">Estimated claim amount</dt><dd className="mt-1">{formatAmount(claim.encounter.estimatedAmount)}</dd></div>
              <div><dt className="text-slate-500">Approved amount</dt><dd className="mt-1">{formatAmount(approvedAmount)}</dd></div>
            </dl>
          </section>
        </div>
        <div className="space-y-5"><CaseChatbox caseId={claim._id} /><AuditTimeline key={version} caseId={claim._id} /></div>
      </div>
      {previewId && <DocumentPreview items={journeyPreviewItems(journey.journeyId, journey.files)} startKey={previewId} onClose={() => setPreviewId("")} />}
      {openStage && <StageDetailModal journeyId={journey.journeyId} initialStage={openStage} onClose={() => setOpenStage(null)} />}
    </div>
  );
}
