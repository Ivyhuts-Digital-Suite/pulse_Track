import { useEffect, useState } from "react";
import { Check, Clock3, HelpCircle, Minus, Paperclip, Pause, X } from "lucide-react";
import { workflowStages, type PatientClaimJourney, type StepDocument, type StepRecordStatus } from "../../types";
import { StageDetailModal } from "./StageDetailModal";

type Side = "tpa" | "insurer";

interface MapStep {
  key: string;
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
      { key: "tpa:eligibility", title: "Eligibility", task: "Verify ID (KYC) & policy", step: 0 },
      { key: "tpa:preAuthRequest", title: "Pre-auth request", task: "Send pre-auth request", step: 1 },
      { key: "tpa:preAuthQuery", title: "Pre-auth query", task: "Answer query, if raised", step: 2 },
      { key: "tpa:enhancementRequest", title: "Enhancement request", task: "Request more, if needed", step: 3 },
      { key: "tpa:dischargeRequest", title: "Discharge request", task: "Send discharge summary & bill", step: 4 },
      { key: "tpa:patientShare", title: "Patient share", task: "Collect before discharge", step: 5 },
      { key: "tpa:claimFile", title: "Claim file", task: "Send claim file", step: 6 },
      { key: "tpa:deficiencyReply", title: "Deficiency reply", task: "Answer query, if raised", step: 7 },
      { key: "tpa:reconciliation", title: "Reconciliation", task: "Record UTR & reconcile", step: 8 },
    ],
  },
  {
    side: "insurer",
    name: "Insurer / TPA Company",
    steps: [
      { key: "insurer:requestReview", title: "Request review", task: "Scrutinize against policy", step: 1 },
      { key: "insurer:preAuthDecision", title: "Pre-auth decision", task: "Approve, query or deny", step: 2 },
      { key: "insurer:enhancementDecision", title: "Enhancement decision", task: "Accept or decline", step: 3 },
      { key: "insurer:finalApproval", title: "Final approval", task: "Approve discharge amount", step: 4 },
      { key: "insurer:fileScrutiny", title: "File scrutiny", task: "Check claim file", step: 6 },
      { key: "insurer:paymentClearance", title: "Payment clearance", task: "Clear or raise deficiency", step: 7 },
      { key: "insurer:payment", title: "Payment", task: "Pay, with any deductions", step: 8 },
    ],
  },
];

const recordStatus: Record<StepRecordStatus, "done" | "hold" | "denied" | "waiting"> = {
  DONE: "done",
  HOLD: "hold",
  DENIED: "denied",
  WAITING: "waiting",
};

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
  const [saved, setSaved] = useState<Record<string, StepRecordStatus | null>>({});
  const [removed, setRemoved] = useState<string[]>([]);
  // Fresh data from the server replaces the local copies.
  useEffect(() => {
    setAdded([]);
    setSaved({});
    setRemoved([]);
  }, [journey]);
  const documents = [...new Map([...(journey.stepDocuments ?? []), ...added].map((item) => [item._id, item])).values()]
    .filter((item) => !removed.includes(item._id));
  const records: Record<string, StepRecordStatus | null> = {
    ...Object.fromEntries((journey.stepRecords ?? []).map((record) => [record.stepKey, record.status])),
    ...saved,
  };
  // Details saved against a step take precedence over what the claim stage implies.
  const statusOf = (side: Side, item: MapStep): StepStatus => {
    const record = records[item.key];
    return record ? recordStatus[record] : stepStatus(journey, side, item.step);
  };

  return (
    <div className="mt-3 space-y-3">
      {maps.map((map) => (
        <section key={map.side} aria-label={`${map.name} journey`} className="rounded-lg border border-slate-200">
          <h3 className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800">{map.name}</h3>
          <div className="overflow-x-auto">
            <ol className="flex py-1" style={{ minWidth: map.steps.length * 104 }}>
              {map.steps.map((item, index) => {
                const status = statusOf(map.side, item);
                const fileCount = documents.filter((document) => document.journeyStep === item.key).length;
                return (
                  <li key={item.key} className="relative flex min-w-0 flex-1">
                    {index < map.steps.length - 1 && (
                      <span className={`pointer-events-none absolute left-1/2 -right-1/2 top-[50px] z-10 mx-2.5 h-0.5 ${status === "done" ? "bg-emerald-600" : "bg-slate-200"}`} aria-hidden="true" />
                    )}
                    <button type="button" onClick={() => setOpenStep(item.key)} aria-haspopup="dialog" aria-label={`${map.name}, stage ${index + 1} ${item.title}: ${statusText[status]}. Open details`} className="group mx-0.5 flex w-full min-w-0 cursor-pointer flex-col items-center rounded-lg px-1 py-1 text-center transition hover:bg-teal-50 hover:ring-1 hover:ring-teal-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700">
                      <span className="mb-2 flex min-h-[28px] items-end justify-center text-[11px] font-semibold leading-tight text-slate-700 group-hover:text-teal-900">
                        <span><span className="mr-1 text-teal-800">{index + 1}</span>{item.title}</span>
                      </span>
                      <Node status={status} />
                      <span className="mt-1.5 block text-[10px] leading-tight text-slate-700">{item.task}</span>
                      <span className={`mt-0.5 block text-[10px] leading-tight ${captionStyles[status]}`}>{statusText[status]}</span>
                      {fileCount > 0 && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">
                          <Paperclip size={10} aria-hidden="true" />{fileCount} {fileCount === 1 ? "file" : "files"}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>
      ))}
      {maps.flatMap((map) => map.steps.map((item, index) => item.key === openStep && (
        <StageDetailModal
          key={item.key}
          journey={journey}
          stepKey={item.key}
          stepNumber={index + 1}
          title={item.title}
          trackName={map.name}
          statusLabel={statusText[statusOf(map.side, item)]}
          statusClass={captionStyles[statusOf(map.side, item)]}
          onStartClaim={onStartClaim}
          onUploaded={(document) => setAdded((previous) => [...previous, document])}
          onSaved={(status) => setSaved((previous) => ({ ...previous, [item.key]: status }))}
          onRemoved={(documentId, recordCleared) => {
            setRemoved((previous) => [...previous, documentId]);
            if (recordCleared) setSaved((previous) => ({ ...previous, [item.key]: null }));
          }}
          onClose={() => setOpenStep("")}
        />
      )))}
      {note && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{note}</p>}
    </div>
  );
}
