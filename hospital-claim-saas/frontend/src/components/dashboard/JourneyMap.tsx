import { useState } from "react";
import { Check, Clock3, HelpCircle, Minus, Pause, Upload, X } from "lucide-react";
import { Link } from "react-router-dom";
import { workflowStages, type ClaimDocument, type PatientClaimJourney, type StepDocument } from "../../types";
import { StepUpload } from "./StepUpload";

type Side = "tpa" | "insurer";

interface MapStep {
  key: string;
  docType: ClaimDocument["docType"];
  title: string;
  task: string;
  /** Position in the overall cashless sequence, used to work out the status. */
  step: number;
}

/** Each side has its own journey, with its own headings and numbering. */
const maps: { side: Side; name: string; steps: MapStep[] }[] = [
  {
    side: "tpa",
    name: "Hospital TPA Desk",
    steps: [
      { key: "tpa:eligibility", docType: "POLICY_CARD", title: "Eligibility", task: "Verify ID (KYC) & policy", step: 0 },
      { key: "tpa:preAuthRequest", docType: "CLINICAL_REPORT", title: "Pre-auth request", task: "Send pre-auth request", step: 1 },
      { key: "tpa:preAuthQuery", docType: "OTHER", title: "Pre-auth query", task: "Answer query, if raised", step: 2 },
      { key: "tpa:enhancementRequest", docType: "OTHER", title: "Enhancement request", task: "Request more, if needed", step: 3 },
      { key: "tpa:dischargeRequest", docType: "DISCHARGE_SUMMARY", title: "Discharge request", task: "Send discharge summary & bill", step: 4 },
      { key: "tpa:patientShare", docType: "OTHER", title: "Patient share", task: "Collect before discharge", step: 5 },
      { key: "tpa:claimFile", docType: "FINAL_BILL", title: "Claim file", task: "Send claim file", step: 6 },
      { key: "tpa:deficiencyReply", docType: "OTHER", title: "Deficiency reply", task: "Answer query, if raised", step: 7 },
      { key: "tpa:reconciliation", docType: "OTHER", title: "Reconciliation", task: "Record UTR & reconcile", step: 8 },
    ],
  },
  {
    side: "insurer",
    name: "Insurer / TPA Company",
    steps: [
      { key: "insurer:requestReview", docType: "OTHER", title: "Request review", task: "Scrutinize against policy", step: 1 },
      { key: "insurer:preAuthDecision", docType: "PRE_AUTH_LETTER", title: "Pre-auth decision", task: "Approve, query or deny", step: 2 },
      { key: "insurer:enhancementDecision", docType: "OTHER", title: "Enhancement decision", task: "Accept or decline", step: 3 },
      { key: "insurer:finalApproval", docType: "OTHER", title: "Final approval", task: "Approve discharge amount", step: 4 },
      { key: "insurer:fileScrutiny", docType: "OTHER", title: "File scrutiny", task: "Check claim file", step: 6 },
      { key: "insurer:paymentClearance", docType: "OTHER", title: "Payment clearance", task: "Clear or raise deficiency", step: 7 },
      { key: "insurer:payment", docType: "OTHER", title: "Payment", task: "Pay, with any deductions", step: 8 },
    ],
  },
];

type StepStatus = "done" | "active" | "waiting" | "hold" | "denied" | "notRequired" | "notRecorded" | "upcoming";

const statusText: Record<StepStatus, string> = {
  done: "Done",
  active: "Action needed",
  waiting: "Waiting",
  hold: "On hold",
  denied: "Denied",
  notRequired: "Not required",
  notRecorded: "Not recorded",
  upcoming: "Not started",
};

const nodeStyles: Record<StepStatus, string> = {
  done: "bg-emerald-600 text-white",
  active: "bg-teal-600 text-white ring-4 ring-teal-100",
  waiting: "bg-sky-600 text-white ring-4 ring-sky-100",
  hold: "bg-amber-500 text-white ring-4 ring-amber-100",
  denied: "bg-rose-600 text-white ring-4 ring-rose-100",
  notRequired: "bg-slate-300 text-white",
  notRecorded: "border-2 border-dashed border-slate-400 bg-white text-slate-500",
  upcoming: "border-2 border-slate-300 bg-white",
};

const captionStyles: Record<StepStatus, string> = {
  done: "text-emerald-700",
  active: "font-semibold text-teal-800",
  waiting: "font-semibold text-sky-700",
  hold: "font-semibold text-amber-700",
  denied: "font-semibold text-rose-700",
  notRequired: "text-slate-500",
  notRecorded: "text-slate-500",
  upcoming: "text-slate-400",
};

/** The claim workflow stage (by position) that each journey step belongs to. */
const stageOfStep = [1, 2, 2, 3, 4, 4, 5, 6, 6];

/** A step the claim has moved past, showing only what the app actually recorded. */
function pastStatus(journey: PatientClaimJourney, side: Side, step: number): StepStatus {
  switch (step) {
    case 2: // Queries are not recorded yet; the decision itself is.
      return side === "tpa" ? "notRecorded" : "done";
    case 3:
      if (journey.enhancementRequested === false) return "notRequired";
      return side === "tpa" && journey.enhancementRequested === true ? "done" : "notRecorded";
    case 5: // The share is entered at discharge, but its collection is not.
      return journey.patientShare === 0 ? "notRequired" : "notRecorded";
    case 7:
      return side === "tpa" ? "notRecorded" : "done";
    default:
      return "done";
  }
}

function stepStatus(journey: PatientClaimJourney, side: Side, step: number): StepStatus {
  if (journey.isAwaitingClaim) return side === "tpa" && step === 0 ? "active" : "upcoming";
  if (journey.pendingDepartment === null) return pastStatus(journey, side, step);

  const current = workflowStages.indexOf(journey.stage);
  const stage = stageOfStep[step];
  // Another department may own the next entry, so the insurance desk is waiting on it.
  const deskStatus: StepStatus = journey.pendingDepartment === "TPA_DESK" ? "active" : "waiting";

  // At settlement the claim file has gone out and nothing further is known until payment arrives.
  if (current === 6) {
    if (step === 6) return side === "tpa" ? "done" : "waiting";
    if (step === 8) return side === "tpa" ? deskStatus : "upcoming";
    return stage < 6 ? pastStatus(journey, side, step) : "upcoming";
  }

  if (stage < current) return pastStatus(journey, side, step);
  if (stage > current) return "upcoming";

  if (current === 2) {
    if (journey.holdState === "AWAITING_INSURER") {
      if (step === 1) return side === "tpa" ? "done" : "waiting";
      return "upcoming";
    }
    if (journey.holdState === "DENIED") {
      if (step === 1) return side === "tpa" ? "hold" : "done";
      return side === "insurer" && step === 2 ? "denied" : "upcoming";
    }
  }
  if (side === "insurer") return "upcoming";
  // The second step of a stage starts after the first.
  if (step === 2 || step === 5) return "upcoming";
  return journey.holdState === "NOT_ELIGIBLE" ? "hold" : deskStatus;
}

const branchNotes = {
  DENIED: "Cashless denied: treatment continues and is billed under hospital rules. Then self-pay with reimbursement, or appeal.",
  NOT_ELIGIBLE: "Eligibility not verified: resolve it with the insurer, or move the patient to self-pay.",
  AWAITING_INSURER: "Waiting for the insurer's pre-authorization decision.",
};

function Node({ status }: { status: StepStatus }) {
  return (
    <span className={`relative z-10 flex h-5 w-5 items-center justify-center rounded-full ${nodeStyles[status]}`} aria-hidden="true">
      {status === "done" && <Check size={12} strokeWidth={3} />}
      {status === "active" && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
      {status === "waiting" && <Clock3 size={11} strokeWidth={3} />}
      {status === "hold" && <Pause size={10} strokeWidth={3} />}
      {status === "denied" && <X size={12} strokeWidth={3} />}
      {status === "notRequired" && <Minus size={12} strokeWidth={3} />}
      {status === "notRecorded" && <HelpCircle size={11} strokeWidth={2.5} />}
    </span>
  );
}

export function JourneyMap({ journey, onStartClaim }: { journey: PatientClaimJourney; onStartClaim?: (patientId: string) => void }) {
  const note = journey.holdState ? branchNotes[journey.holdState] : "";
  const [openStep, setOpenStep] = useState("");
  const [added, setAdded] = useState<StepDocument[]>([]);
  const documents = [...new Map([...(journey.stepDocuments ?? []), ...added].map((item) => [item._id, item])).values()];

  return (
    <div className="mt-3 space-y-3">
      {maps.map((map) => {
        const selected = map.steps.find((item) => item.key === openStep);
        return (
        <section key={map.side} aria-label={`${map.name} journey`} className="rounded-lg border border-slate-200">
          <h3 className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800">{map.name}</h3>
          <div className="overflow-x-auto">
            <ol className="flex py-2" style={{ minWidth: map.steps.length * 104 }}>
              {map.steps.map((item, index) => {
                const status = stepStatus(journey, map.side, item.step);
                const isOpen = journey.pendingDepartment !== null && ["active", "waiting", "hold", "denied"].includes(status);
                const label = `${map.name}, ${item.task}: ${statusText[status]}`;
                const fileCount = documents.filter((document) => document.journeyStep === item.key).length;
                return (
                  <li key={item.title} className="relative flex min-w-0 flex-1 flex-col items-center px-1 text-center">
                    <p className="mb-2 flex min-h-[28px] items-end justify-center text-[11px] font-semibold leading-tight text-slate-700">
                      <span><span className="mr-1 text-teal-800">{index + 1}</span>{item.title}</span>
                    </p>
                    <div className="relative flex w-full justify-center">
                      {index < map.steps.length - 1 && (
                        <span className={`absolute left-1/2 -right-1/2 top-2.5 h-0.5 ${status === "done" ? "bg-emerald-600" : "bg-slate-200"}`} aria-hidden="true" />
                      )}
                      {isOpen && journey.isAwaitingClaim ? (
                        <button type="button" onClick={() => journey.patientProfile && onStartClaim?.(journey.patientProfile.patientId)} aria-label={`Start claim. ${label}`} className="relative z-10 rounded-full">
                          <Node status={status} />
                        </button>
                      ) : isOpen ? (
                        <Link to={journey.actionUrl} aria-label={label} className="relative z-10 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-700">
                          <Node status={status} />
                        </Link>
                      ) : (
                        <span title={label} className="relative z-10"><Node status={status} /></span>
                      )}
                    </div>
                    <p className="mt-1.5 text-[10px] leading-tight text-slate-700">{item.task}</p>
                    <p className={`mt-0.5 text-[10px] leading-tight ${captionStyles[status]}`}>{statusText[status]}</p>
                    {!journey.isAwaitingClaim && (
                      <button type="button" onClick={() => setOpenStep(openStep === item.key ? "" : item.key)} aria-expanded={openStep === item.key} aria-label={`Upload documents for ${map.name}, ${item.title}`} className={`mt-1.5 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${openStep === item.key ? "border-teal-700 bg-teal-50 text-teal-800" : "border-slate-300 text-slate-600 hover:border-teal-700 hover:text-teal-800"}`}>
                        <Upload size={10} aria-hidden="true" />
                        {fileCount === 0 ? "Upload" : `${fileCount} ${fileCount === 1 ? "file" : "files"}`}
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
          {selected && (
            <StepUpload
              key={selected.key}
              claimId={journey.claimId}
              stepKey={selected.key}
              heading={`${map.name} · ${selected.title}`}
              defaultType={selected.docType}
              documents={documents.filter((document) => document.journeyStep === selected.key)}
              onUploaded={(document) => setAdded((previous) => [...previous, document])}
              onClose={() => setOpenStep("")}
            />
          )}
        </section>
        );
      })}
      {journey.isAwaitingClaim && <p className="text-[11px] text-slate-500">Start the claim to upload documents against each step.</p>}
      {note && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{note}</p>}
    </div>
  );
}
