import axios from "axios";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { axiosClient } from "../../api/axiosClient";
import { SmartCombobox } from "../SmartCombobox";
import { useAuth } from "../../context/AuthContext";
import { workflowLabels, workflowStages, type ClaimCase, type UserRole, type WorkflowStage } from "../../types";
import {
  getDiagnosisOptions,
  getPayerOptions,
  getTpaOptionLabels,
  getTpaOptions,
} from "../../data/claimOptions";
import type { StaffAccount } from "../../data/demoStaff";
import { getStageData, stageFormConfig, type StageField } from "./stageFormConfig";

type FieldValue = string | boolean;

function getActionLabel(
  stage: WorkflowStage,
  role: UserRole | undefined,
  values: Record<string, FieldValue>,
): string {
  switch (stage) {
    case "01_REGISTER":
      return "Complete Registration & Send to TPA";
    case "02_ASSESS_VERIFY":
      return String(values.eligibilityVerified) === "false"
        ? "Save & Hold: Eligibility Not Verified"
        : "Verify Policy & Forward to Clinical";
    case "03_PRE_AUTHORIZE":
      if (values.preAuthStatus === "APPROVED") return "Record Approval & Start Treatment";
      if (values.preAuthStatus === "DENIED") return "Record Denial & Hold Claim";
      if (role === "CLINICAL") return "Submit Clinical Estimate to TPA";
      if (values.preAuthStatus === "PENDING") return "Save Pending Pre-Authorization";
      return "Record Pre-Auth & Start Treatment";
    case "04_TREAT_MONITOR":
      return values.enhancementRequested === true
        ? "Save Treatment & Request Enhancement"
        : "Complete Treatment & Move to Discharge";
    case "05_DISCHARGE":
      return role === "FRONT_DESK" ? "Finalize Bill & Send to TPA" : "Save Discharge Summary";
    case "06_SUBMIT_CLAIM":
      return String(values.insurerQueryNote ?? "").trim()
        ? "Submit Claim & Record Insurer Query"
        : "Dispatch Final Claim Packet";
    case "07_SETTLE_CLOSE":
      return "Record Payout & Close Claim";
  }
}

function fieldValueForForm(value: unknown, field: StageField): FieldValue | undefined {
  if (value === undefined || value === null) return undefined;
  if (field.kind === "checkbox") return value === true;
  return String(value);
}

function carriedForwardValue(claim: ClaimCase, stage: WorkflowStage, key: string): unknown {
  const register = claim.stageData?.register;
  const assessment = claim.stageData?.assessVerify;
  const preAuthorize = claim.stageData?.preAuthorize;
  const treatment = claim.stageData?.treatMonitor;
  const discharge = claim.stageData?.discharge;
  const approvedAmount = preAuthorize?.approvedAmount;
  const estimatedAmount = claim.encounter.estimatedAmount ?? assessment?.estimatedAmount ?? preAuthorize?.estimatedCost;
  const diagnosis = discharge?.diagnosis || treatment?.diagnosis || preAuthorize?.diagnosis ||
    assessment?.diagnosis || claim.encounter.diagnosis || "";

  switch (stage) {
    case "01_REGISTER":
      if (key === "insurerName") return claim.policy.insurer || register?.insurerName || claim.policy.tpa || register?.tpaName || "";
      if (key === "tpaName") return claim.policy.tpa || register?.tpaName || claim.policy.insurer || register?.insurerName || "";
      if (key === "policyNumber") return claim.policy.policyNumber || register?.policyNumber || "";
      return undefined;
    case "02_ASSESS_VERIFY":
      if (key === "diagnosis") return diagnosis;
      if (key === "idProofType") return register?.idProofType || "";
      if (key === "insurerName") return assessment?.insurerName || register?.insurerName || claim.policy.insurer || register?.tpaName || claim.policy.tpa || "";
      if (key === "tpaName") return assessment?.tpaName || register?.tpaName || claim.policy.tpa || register?.insurerName || claim.policy.insurer || "";
      if (key === "policyNumber") return assessment?.policyNumber || register?.policyNumber || claim.policy.policyNumber || "";
      if (key === "estimatedAmount") return assessment?.estimatedAmount ?? estimatedAmount;
      return undefined;
    case "03_PRE_AUTHORIZE":
      if (key === "diagnosis") return preAuthorize?.diagnosis ?? diagnosis;
      if (key === "estimatedCost") return preAuthorize?.estimatedCost ?? estimatedAmount;
      if (key === "approvedAmount") return approvedAmount ?? estimatedAmount;
      return undefined;
    case "04_TREAT_MONITOR":
      if (key === "diagnosis") return treatment?.diagnosis ?? diagnosis;
      if (key === "estimatedCost") return treatment?.estimatedCost ?? estimatedAmount;
      return undefined;
    case "05_DISCHARGE":
      if (key === "diagnosis") return discharge?.diagnosis ?? diagnosis;
      if (key === "finalBillAmount") return discharge?.finalBillAmount ?? approvedAmount ?? estimatedAmount;
      if (key === "finalCashlessApproved") return discharge?.finalCashlessApproved ?? approvedAmount ?? estimatedAmount;
      return undefined;
    case "06_SUBMIT_CLAIM":
      if (key === "claimedAmount") return claim.stageData?.submitClaim?.claimedAmount ?? approvedAmount ??
        discharge?.finalBillAmount ?? estimatedAmount;
      return undefined;
    case "07_SETTLE_CLOSE":
      if (key === "settledAmount") return claim.stageData?.settleClose?.settledAmount ?? approvedAmount ??
        claim.stageData?.submitClaim?.claimedAmount ?? discharge?.finalBillAmount ?? estimatedAmount;
      return undefined;
  }
}

export function StageActionPanel({ claim, onUpdated, selectedStage = claim.stage }: { claim: ClaimCase; onUpdated: () => void; selectedStage?: WorkflowStage }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [formData, setFormData] = useState<Record<string, FieldValue>>({});
  const [claimsForOptions, setClaimsForOptions] = useState<ClaimCase[]>([]);
  const [activeStaff, setActiveStaff] = useState<StaffAccount[]>([]);
  const [optionsError, setOptionsError] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const config = stageFormConfig[selectedStage];
  const currentIndex = workflowStages.indexOf(claim.stage);
  const selectedIndex = workflowStages.indexOf(selectedStage);
  const isCompletedStage = !claim.isClosed
    ? selectedIndex < currentIndex
    : selectedIndex < workflowStages.length;
  const isLockedClosedStage = claim.isClosed && selectedIndex === workflowStages.length - 1;
  const isReadOnlyStage = isCompletedStage || isLockedClosedStage;
  const nextStage = workflowStages[currentIndex + 1];
  const isFinalStage = currentIndex === workflowStages.length - 1;
  const canComplete = user?.role === "ADMIN" || Boolean(user && config.allowedRoles.includes(user.role));
  const actionLabel = getActionLabel(selectedStage, user?.role, formData);
  const holdMessage = isReadOnlyStage || selectedStage !== claim.stage
    ? ""
    : selectedStage === "02_ASSESS_VERIFY" && claim.stageData?.assessVerify?.eligibilityVerified === false
      ? "On hold: eligibility is not verified. The claim moves forward once eligibility is recorded as verified."
      : selectedStage === "03_PRE_AUTHORIZE" && claim.stageData?.preAuthorize?.preAuthStatus === "DENIED"
        ? "On hold: pre-authorization was denied. Record an approval after an appeal to continue."
        : selectedStage === "03_PRE_AUTHORIZE" && claim.stageData?.preAuthorize?.preAuthStatus === "PENDING"
          ? "Waiting for the insurer. The claim moves forward once pre-authorization is approved."
          : "";

  useEffect(() => {
    if (!config.fields.some((field) => ["diagnosis", "insurerName", "tpaName"].includes(field.key))) return;
    let active = true;
    Promise.all([
      axiosClient.get<ClaimCase[]>("/claims"),
      axiosClient.get<StaffAccount[]>("/users/active"),
    ])
      .then(([claimsResponse, staffResponse]) => {
        if (!active) return;
        setClaimsForOptions(claimsResponse.data);
        setActiveStaff(staffResponse.data);
        setOptionsError("");
      })
      .catch((requestError: unknown) => {
        console.error("Unable to load claim form suggestions", requestError);
        if (active) setOptionsError("Some suggestions could not be loaded. You can still enter custom values.");
      });
    return () => {
      active = false;
    };
  }, [claim._id, config]);

  useEffect(() => {
    const savedData = getStageData(claim, selectedStage) as Record<string, unknown> | undefined;
    const initialData: Record<string, FieldValue> = {};
    for (const field of config.fields) {
      const value = fieldValueForForm(savedData?.[field.key], field);
      if (value !== undefined) initialData[field.key] = value;
      else {
        const carriedValue = fieldValueForForm(carriedForwardValue(claim, selectedStage, field.key), field);
        if (carriedValue !== undefined) initialData[field.key] = carriedValue;
      }
      if (field.key === "consentSigned" && value === undefined) initialData[field.key] = false;
    }
    setFormData(initialData);
    setNote("");
    setError("");
  }, [claim, config, selectedStage]);

  function setField(key: string, value: FieldValue): void {
    setFormData((previous) => ({ ...previous, [key]: value }));
  }

  function isConditionRequired(field: StageField): boolean {
    if (!field.requiredWhen) return false;
    return String(formData[field.requiredWhen.key] ?? "") === String(field.requiredWhen.value);
  }

  const optionsClaims = useMemo(
    () => claimsForOptions.some((item) => item._id === claim._id)
      ? claimsForOptions
      : [...claimsForOptions, claim],
    [claimsForOptions, claim],
  );
  const diagnosisOptions = useMemo(() => getDiagnosisOptions(optionsClaims), [optionsClaims]);
  const insurerOptions = useMemo(() => getPayerOptions(activeStaff, optionsClaims), [activeStaff, optionsClaims]);
  const tpaOptions = useMemo(() => getTpaOptions(activeStaff, optionsClaims), [activeStaff, optionsClaims]);
  const tpaOptionLabels = useMemo(() => getTpaOptionLabels(activeStaff), [activeStaff]);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isReadOnlyStage || selectedStage !== claim.stage || !canComplete || (!nextStage && !isFinalStage) || claim.isClosed) return;
    if (saving) return;
    setSaving(true);
    setError("");
    const data: Record<string, string | number | boolean> = {};

    for (const field of config.fields) {
      const value = formData[field.key];
      if (field.kind === "checkbox") {
        data[field.key] = value === true;
      } else if (field.kind === "select") {
        const selected = field.options?.find((option) => String(option.value) === String(value ?? ""));
        if (selected && selected.value !== "") data[field.key] = selected.value;
      } else if (value !== undefined && value !== "") {
        data[field.key] = field.kind === "number" ? Number(value) : String(value).trim();
      }
    }

    try {
      await axiosClient.patch(`/claims/${claim._id}/stage`, { stage: nextStage ?? claim.stage, data, note });
      setNote("");
      window.dispatchEvent(new CustomEvent("claims-updated"));
      await Promise.all([
        axiosClient.get("/claims/journeys").catch(() => undefined),
        axiosClient.get("/claims").catch(() => undefined),
        axiosClient.get("/patients").catch(() => undefined),
      ]);
      onUpdated();
    } catch (requestError) {
      const message = axios.isAxiosError<{ message?: string }>(requestError)
        ? requestError.response?.data.message
        : undefined;
      setError(message ?? "Could not update this claim stage. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const completedData = getStageData(claim, selectedStage) as Record<string, unknown> | undefined;
  const completedRecord = claim.stageHistory?.find((entry) => entry.stage === selectedStage);
  const completedTimestamp = completedRecord?.completedAt
    ? new Date(completedRecord.completedAt)
    : claim.isClosed && selectedStage === "07_SETTLE_CLOSE"
      ? claim.closedAt ? new Date(claim.closedAt) : null
      : null;
  const currentStageTabs: Record<WorkflowStage, string> = {
    "01_REGISTER": "registration",
    "02_ASSESS_VERIFY": "clinical",
    "03_PRE_AUTHORIZE": "preauth",
    "04_TREAT_MONITOR": "treatment",
    "05_DISCHARGE": "discharge",
    "06_SUBMIT_CLAIM": "submission",
    "07_SETTLE_CLOSE": "settlement",
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-900">Stage actions</h2>
      <p className="mt-1 text-sm text-slate-500">
        Current stage: {workflowLabels[claim.stage]} · {user?.role?.replace("_", " ")}
      </p>
      {holdMessage && <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{holdMessage}</p>}
      {claim.statusNote && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{claim.statusNote}</p>}

      {isReadOnlyStage ? (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
          <p className="font-semibold text-emerald-800">✓ Completed</p>
          {completedTimestamp && !Number.isNaN(completedTimestamp.getTime()) && (
            <p className="mt-1 text-xs text-slate-600">
              Completed {completedTimestamp.toLocaleString()}
            </p>
          )}
          {completedData && Object.keys(completedData).length > 0 && (
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">
              {config.fields.map((field) => {
                const value = completedData[field.key];
                if (value === undefined || value === "") return null;
                return (
                  <div key={field.key}>
                    <dt className="text-xs text-slate-500">{field.label}</dt>
                    <dd className="mt-0.5 text-sm text-slate-800">
                      {typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
          <button
            type="button"
            onClick={() => navigate(`/claims/${claim._id}?tab=${currentStageTabs[claim.stage]}`)}
            className="mt-4 rounded-lg bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800"
          >
            Go to Current Pending Stage →
          </button>
        </div>
      ) : !claim.isClosed ? (
        <form onSubmit={(event) => void submit(event)} className="mt-4 space-y-4">
          {!canComplete && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              This stage can be completed by {config.allowedRoles.map((role) => role.replace("_", " ")).join(", ")}, or an Admin.
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {config.fields.map((field) => {
              const value = formData[field.key] ?? "";
              const required = Boolean(field.required || isConditionRequired(field));
              const controlClass = "mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-teal-600 disabled:bg-slate-50";

              return (
                <label key={field.key} className={`block text-sm font-medium text-slate-700 ${field.kind === "textarea" ? "sm:col-span-2" : ""}`}>
                  {field.label}{required && <span className="ml-1 text-red-600" aria-hidden="true">*</span>}
                  {["diagnosis", "insurerName", "tpaName"].includes(field.key) ? (
                    <SmartCombobox
                      id={`stage-${claim._id}-${field.key}`}
                      required={required}
                      disabled={!canComplete || saving}
                      maxLength={field.key === "diagnosis" ? 1000 : 120}
                      value={String(value)}
                      options={field.key === "diagnosis" ? diagnosisOptions : field.key === "tpaName" ? tpaOptions : insurerOptions}
                      optionLabels={field.key === "diagnosis" ? undefined : tpaOptionLabels}
                      menuHeading={field.key === "diagnosis" ? "Sample presets (or type custom)" : undefined}
                      onChange={(nextValue) => setField(field.key, nextValue)}
                    />
                  ) : field.kind === "textarea" ? (
                    <textarea required={required} disabled={!canComplete || saving} value={String(value)} onChange={(event) => setField(field.key, event.target.value)} className={controlClass} rows={3} />
                  ) : field.kind === "checkbox" ? (
                    <span className="mt-2 flex items-center gap-2">
                      <input required={required} disabled={!canComplete || saving} type="checkbox" checked={value === true} onChange={(event) => setField(field.key, event.target.checked)} className="h-4 w-4 accent-teal-700" />
                      <span className="text-sm font-normal text-slate-600">Confirm</span>
                    </span>
                  ) : field.kind === "select" ? (
                    <select required={required} disabled={!canComplete || saving} value={String(value)} onChange={(event) => setField(field.key, event.target.value)} className={controlClass}>
                      {field.options?.map((option, index) => <option key={`${field.key}-${index}`} value={String(option.value)}>{option.label}</option>)}
                    </select>
                  ) : (
                    <input
                      required={required}
                      disabled={!canComplete || saving}
                      type={field.kind}
                      min={field.kind === "number" ? field.min : undefined}
                      step={field.kind === "number" ? field.step : undefined}
                      value={String(value)}
                      onChange={(event) => setField(field.key, event.target.value)}
                      className={controlClass}
                    />
                  )}
                </label>
              );
            })}
          </div>
          {optionsError && <p role="status" className="text-xs text-amber-700">{optionsError}</p>}
          <label className="block text-sm font-medium text-slate-700">
            Handoff note
            <textarea disabled={!canComplete || saving} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} className="mt-1 w-full rounded-lg border border-slate-200 p-3 text-sm outline-none focus:border-teal-600 disabled:bg-slate-50" rows={2} placeholder="Optional note for the next team" />
          </label>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={!canComplete || saving}
            className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {saving
              ? `${actionLabel}…`
              : actionLabel}
          </button>
        </form>
      ) : <p className="mt-3 text-sm text-emerald-700">This claim is settled and closed.</p>}
    </section>
  );
}
