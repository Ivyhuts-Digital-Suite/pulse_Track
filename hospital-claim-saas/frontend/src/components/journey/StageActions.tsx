/** The status summary and action forms shown for each stage. */
import { useState, type FormEvent, type ReactNode } from "react";
import { CheckCircle2, Lock, Mail, Paperclip, Pencil, RefreshCw, Send } from "lucide-react";
import { detectIdProof } from "../../lib/idProof";
import { approvedAmountHint } from "../../lib/ocr/approvedAmount";
import { confirmDialog } from "../../lib/confirm";
import { stageSettings } from "../../data/journeyStages";
import { decisionLabels, fileKindLabels, type ClaimPrefill, type FileKind, type InsurerDecision, type JourneyDetail, type JourneyFile, type NoticeKind, type StageNumber } from "../../types/journey";
import { formatAmount, formatDateTime, inputClass, primaryClass, secondaryClass, toAmount } from "./ui";

export interface ActionProps {
  detail: JourneyDetail;
  disabled: boolean;
  canEdit: boolean;
  run: (action: string, body: object, success: string) => Promise<boolean>;
  fetchPersonalMail: () => void;
  onCreateClaim: (prefill: ClaimPrefill) => void;
  /** Opens the file picker to add a document to the stage being shown. */
  onAttach?: () => void;
}

function gmailBlocker(detail: JourneyDetail): string {
  if (!detail.gmail.allowed) return detail.gmail.reason ?? "Your account cannot use Gmail.";
  return detail.gmail.configured ? "" : "Gmail is not configured. Record the step manually.";
}

function Box({ title, children, tone = "slate" }: { title: string; children: ReactNode; tone?: "slate" | "amber" | "rose" | "emerald" | "sky" }) {
  const tones = {
    slate: "border-line bg-surface",
    amber: "border-amber-200 bg-amber-50",
    rose: "border-rose-200 bg-rose-50",
    emerald: "border-emerald-200 bg-emerald-50",
    sky: "border-sky-200 bg-sky-50",
  };
  return (
    <section className={`space-y-2.5 rounded-lg border p-3 ${tones[tone]}`}>
      <h4 className="text-xs font-semibold text-ink">{title}</h4>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-xs font-medium text-muted"><span className="mb-1 block">{label}</span>{children}</label>;
}

function Facts({ items }: { items: Array<[string, string | undefined]> }) {
  const shown = items.filter((item): item is [string, string] => Boolean(item[1]) && item[1] !== "—");
  if (shown.length === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
      {shown.map(([label, value]) => (
        <div key={label}><dt className="text-[11px] text-muted">{label}</dt><dd className="break-words text-xs font-medium text-ink">{value}</dd></div>
      ))}
    </dl>
  );
}

/** Buttons that either send through Gmail or only record that the step was done outside the app. */
function SendButtons({ detail, disabled, sendLabel, manualLabel, onSend }: {
  detail: JourneyDetail;
  disabled: boolean;
  sendLabel: string;
  manualLabel: string;
  onSend: (send: boolean) => void;
}) {
  const blocker = gmailBlocker(detail);
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={disabled || Boolean(blocker)} title={blocker} onClick={() => onSend(true)} className={primaryClass}><Send size={13} /> {sendLabel}</button>
        <button type="button" disabled={disabled} onClick={() => onSend(false)} className={secondaryClass}>{manualLabel}</button>
      </div>
      {blocker && <p className="mt-1.5 text-[11px] text-amber-700">{blocker}</p>}
    </div>
  );
}

/** The required documents of stage 1 or 2 not yet received, and those that have been. */
export function documentNeeds(detail: JourneyDetail, stage: 1 | 2): { missing: FileKind[]; received: FileKind[] } {
  const has = (kind: FileKind) => detail.files.some((file) => file.stage === stage && file.kind === kind && file.stored);
  const required = stageSettings[stage].required;
  return { missing: required.filter((kind) => !has(kind)), received: required.filter(has) };
}

const listed = (kinds: FileKind[]): string => kinds.map((kind) => fileKindLabels[kind]).join(", ");

function PatientActions({ detail, disabled, canEdit, run, fetchPersonalMail }: ActionProps) {
  const [email, setEmail] = useState(detail.patientEmail ?? "");
  const blocker = !detail.gmail.allowed || !detail.gmail.configured
    ? gmailBlocker(detail)
    : !detail.patientEmail ? "Save the patient's email address to search the mailbox." : "";
  return (
    <Box title="Patient's personal email">
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void run("setPatientEmail", { email: email.trim() }, "Patient email saved."); }}>
        <input type="email" aria-label="Patient email" value={email} disabled={!canEdit || disabled} onChange={(event) => setEmail(event.target.value)} placeholder="patient@example.com" className={inputClass} />
        {canEdit && <button type="submit" disabled={disabled || email.trim() === (detail.patientEmail ?? "")} className={secondaryClass}>Save</button>}
      </form>
      {canEdit && (
        <div>
          <button type="button" disabled={disabled || Boolean(blocker)} onClick={fetchPersonalMail} className={secondaryClass}><Mail size={13} /> Fetch from Personal Mail</button>
          <p className="mt-1.5 text-[11px] text-muted">{blocker || "Searches the hospital mailbox for attachments sent from this address."}</p>
        </div>
      )}
    </Box>
  );
}

const noticeNames: Record<NoticeKind, string> = { approval: "Approval", settlement: "Settlement", rejection: "Rejection" };

/** Whether the patient was emailed about an outcome, and a way to send again when it failed. */
function Notice({ kind, detail, disabled, canEdit, run }: ActionProps & { kind: NoticeKind }) {
  const notice = detail.data.notices?.[kind];
  if (!notice) return null;
  if (notice.status === "SENT") {
    return (
      <Box title={`${noticeNames[kind]} email sent to the patient`} tone="emerald">
        <Facts items={[["Sent to", notice.to], ["Sent", formatDateTime(notice.at)]]} />
      </Box>
    );
  }
  return (
    <Box title={`${noticeNames[kind]} email was not sent`} tone="rose">
      <p role="alert" className="text-xs text-muted">{notice.message}</p>
      {canEdit && detail.patientEmail && <p className="text-[11px] text-muted">To: {detail.patientEmail}</p>}
      {canEdit && <button type="button" disabled={disabled} onClick={() => void run("sendNotice", { kind }, "Email sent to the patient.")} className={primaryClass}><Send size={13} /> Send Email &amp; Notify Patient</button>}
    </Box>
  );
}

function claimPrefill(detail: JourneyDetail, current: Record<string, string>): ClaimPrefill {
  const hospital = { ...detail.data.fields?.["2"], ...(current.diagnosis ? current : {}) };
  const amount = hospital.finalBillAmount ?? (detail.data.draft?.amount !== undefined ? String(detail.data.draft.amount) : undefined);
  return {
    diagnosis: hospital.diagnosis ?? detail.data.draft?.diagnosis,
    estimatedAmount: amount,
    insurer: detail.data.fields?.["1"]?.insurerName,
    policyNumber: detail.data.fields?.["1"]?.policyNumber,
    idProofType: detectIdProof(detail.files) || undefined,
  };
}

function HospitalActions({ detail, disabled, canEdit, onCreateClaim, current }: ActionProps & { current: Record<string, string> }) {
  const { hospital, draft } = detail.data;
  // The claim is confirmed once stages 1 and 2 are both saved, and so verified.
  const reviewed = detail.stages[0].state === "VERIFIED" && detail.stages[1].state === "COMPLETE";
  const locked = detail.stages[0].state !== "VERIFIED";
  const needs = documentNeeds(detail, 2);
  return (
    <>
      {!detail.claimId && !detail.onHold && (draft || reviewed) && (
        <Box title={reviewed ? "Stages 1 and 2 are saved" : "Draft claim from hospital mail"} tone={reviewed ? "emerald" : "sky"}>
          {draft && <Facts items={[["Received", formatDateTime(draft.detectedAt)], ["Subject", draft.subject], ["Diagnosis", draft.diagnosis], ["Bill amount", formatAmount(draft.amount)]]} />}
          {!reviewed
            ? <p className="text-[11px] text-muted">Save stage 1 and stage 2 to verify their documents. The claim can be confirmed after that.</p>
            : detail.canCreateClaim
              ? (
                <>
                  <p className="text-[11px] text-muted">The patient's documents and the hospital's are verified. Confirm the claim to send it on.</p>
                  <button type="button" disabled={disabled} onClick={() => onCreateClaim(claimPrefill(detail, current))} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-on-gold shadow-sm hover:bg-gold-hover disabled:opacity-50">Confirm & Create Claim →</button>
                </>
              )
              : <p className="text-[11px] text-muted">Stages 1 and 2 are saved. The TPA / Insurance Desk will confirm and create the claim.</p>}
        </Box>
      )}
      <Box title="Request to hospital">
        <Facts items={[["Requested", hospital?.requestedAt ? `${formatDateTime(hospital.requestedAt)}${hospital.method === "MANUAL" ? " (recorded manually)" : ""}` : undefined], ["Sent to", hospital?.requestedTo]]} />
        {locked && !detail.closed && (
          <p role="status" className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2.5 py-2 text-xs font-medium text-amber-800">
            <Lock size={13} className="mt-0.5 shrink-0" />
            <span>Complete &amp; verify Stage 1 (Patient Documentation) first.{hospital?.queuedTo && <span className="block font-normal text-muted">The request to {hospital.queuedTo} goes automatically once stage 1 is verified.</span>}</span>
          </p>
        )}
        {canEdit && !detail.closed && !locked && needs.missing.length === 0 && <p className="text-xs text-muted">All the hospital's documents have arrived. Check them and save the stage.</p>}
        {canEdit && !detail.closed && !locked && needs.missing.length > 0 && (
          <p className="text-xs text-muted">Still missing: <span className="font-medium">{listed(needs.missing)}</span>. Request them with the button next to Manual Upload.</p>
        )}
      </Box>
    </>
  );
}

function SubmitForm({ detail, disabled, run }: ActionProps) {
  const defaultAmount = detail.data.fields?.["2"]?.finalBillAmount ?? String(detail.claim?.encounter.estimatedAmount ?? "");
  const [to, setTo] = useState(detail.suggestedRecipients.insurer);
  // Follows the hospital bill, which may still be being read, until the operator types an amount.
  const [typed, setClaimed] = useState<string | null>(null);
  const claimed = typed ?? defaultAmount;
  const [note, setNote] = useState("");
  const [includeGovId, setIncludeGovId] = useState(true);
  /** Other stage 1 documents the operator chose to send. */
  const [extra, setExtra] = useState<string[]>([]);
  const missing = [
    detail.claimId ? "" : "Create the claim (stage 2).",
    detail.stages[0].state === "VERIFIED" ? "" : "Verify the government ID and policy card (stage 1).",
    detail.stages[1].state === "COMPLETE" ? "" : "Verify the diagnosis report, clinical notes and itemized bill (stage 2).",
  ].filter(Boolean);
  const amount = toAmount(claimed);
  const papers = detail.files.filter((file) => file.stage === 1 || file.stage === 2);
  const verified = papers.filter((file) => file.verified);
  const always = (file: (typeof papers)[number]) => file.stage === 2 || file.kind === "POLICY_CARD";

  if (missing.length > 0) {
    return (
      <Box title="Before the claim can be submitted" tone="amber">
        <ul className="list-disc space-y-1 pl-4 text-xs text-muted">{missing.map((item) => <li key={item}>{item}</li>)}</ul>
      </Box>
    );
  }
  return (
    <Box title="Submit claim to insurer">
      <Field label="Insurer email"><input type="email" value={to} disabled={disabled} onChange={(event) => setTo(event.target.value)} placeholder="claims@insurer.example" className={inputClass} /></Field>
      <Field label="Claimed amount (INR)"><input inputMode="decimal" value={claimed} disabled={disabled} onChange={(event) => setClaimed(event.target.value)} className={inputClass} /></Field>
      <Field label="Note to insurer (optional)"><textarea rows={2} value={note} disabled={disabled} onChange={(event) => setNote(event.target.value)} className={inputClass} /></Field>
      <label className="flex items-start gap-2 text-xs text-muted">
        <input type="checkbox" checked={includeGovId} disabled={disabled} onChange={(event) => setIncludeGovId(event.target.checked)} className="mt-0.5 accent-gold" />
        <span>Also attach the government ID card<span className="block text-[11px] text-amber-700">The attached image shows the full ID number. The email text only ever shows the last four digits.</span></span>
      </label>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-medium text-muted">Documents in this email</legend>
        {verified.map((file) => {
          const optional = !file.idCard && !always(file);
          const included = file.idCard ? includeGovId : always(file) || extra.includes(file._id);
          return (
            <label key={file._id} className={`flex items-center gap-2 text-xs ${included ? "text-muted" : "text-muted-dim"}`}>
              <input type="checkbox" checked={included} disabled={disabled || !optional} onChange={(event) => setExtra((previous) => event.target.checked ? [...previous, file._id] : previous.filter((id) => id !== file._id))} className="accent-gold" />
              <span className="break-all">{fileKindLabels[file.kind]} · {file.originalName}</span>
              {file.idCard && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">Government ID</span>}
            </label>
          );
        })}
        {papers.length > verified.length && <p className="text-[11px] text-muted">Documents that are not verified are not sent.</p>}
      </fieldset>
      <SendButtons detail={detail} disabled={disabled || !amount} sendLabel="Send Email & Submit Claim to Insurer" manualLabel="Mark as Submitted" onSend={(send) => {
        void run("submitInsurer", { to: to.trim(), send, claimedAmount: amount, includeGovId, extraFileIds: extra, ...(note.trim() ? { note: note.trim() } : {}) }, send ? "Claim sent to the insurer." : "Claim marked as submitted.");
      }} />
    </Box>
  );
}

function DecisionForm({ detail, disabled, run }: ActionProps) {
  const insurer = detail.data.insurer!;
  const [decision, setDecision] = useState<InsurerDecision | "">("");
  // Until the operator types, an approved or partial decision takes an amount the insurer explicitly stated.
  const [typedApproved, setApproved] = useState<string | null>(null);
  const [reference, setReference] = useState(insurer.reference ?? "");
  const [reason, setReason] = useState("");
  const suggestion = insurer.suggestion;
  const needsAmount = decision === "APPROVED" || decision === "PARTIAL";
  const hint = approvedAmountHint(detail);
  const approved = typedApproved ?? (needsAmount && hint ? String(hint.amount) : "");
  const needsReason = decision !== "" && decision !== "APPROVED";
  const emailsPatient = decision === "APPROVED" || decision === "REJECTED";
  const noEmail = gmailBlocker(detail) ? "Gmail is not available to you" : detail.patientEmail ? "" : "no patient email is saved (add it on stage 1)";

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (!decision) return;
    void run("decide", {
      decision,
      ...(needsAmount ? { approvedAmount: toAmount(approved) } : {}),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
      ...(needsReason ? { reason: reason.trim() } : {}),
    }, "Insurer decision recorded.");
  }

  return (
    <>
      {suggestion && (
        <Box title={`Latest insurer email reads as: ${decisionLabels[suggestion.decision]}`} tone="amber">
          <p className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-xs text-muted">{suggestion.excerpt}</p>
          <p className="text-[11px] text-muted">{formatDateTime(suggestion.at)} · A suggestion from the wording. Confirm it before it counts.</p>
          <div className="flex gap-2">
            <button type="button" disabled={disabled} className={secondaryClass} onClick={() => {
              setDecision(suggestion.decision);
              if (suggestion.amount !== undefined) setApproved(String(suggestion.amount));
              setReason(suggestion.decision === "APPROVED" ? "" : suggestion.excerpt.slice(0, 500));
            }}>Use suggestion</button>
            <button type="button" disabled={disabled} className={secondaryClass} onClick={() => void run("dismissSuggestion", {}, "Suggestion dismissed.")}>Dismiss</button>
          </div>
        </Box>
      )}
      <form onSubmit={submit}>
        <Box title="Record the insurer's decision">
          <Field label="Decision">
            <select required value={decision} disabled={disabled} onChange={(event) => setDecision(event.target.value as InsurerDecision | "")} className={inputClass}>
              <option value="">Select decision</option>
              {(Object.keys(decisionLabels) as InsurerDecision[]).map((key) => <option key={key} value={key}>{key === "QUERY" ? "Query (documents requested)" : decisionLabels[key]}</option>)}
            </select>
          </Field>
          {needsAmount && (
            <Field label="Approved amount (INR)">
              <input required inputMode="decimal" value={approved} disabled={disabled} onChange={(event) => setApproved(event.target.value)} className={inputClass} />
              <span className="mt-0.5 block text-[11px] font-normal">{typedApproved === null && hint
                ? <span className="text-sky-700">Filled from {hint.source} · check it against the letter</span>
                : !approved && <span className="text-amber-700">No approved amount was found in the reply. Enter it from the approval letter.</span>}</span>
            </Field>
          )}
          {needsReason && <Field label={decision === "QUERY" ? "What is the insurer asking for?" : "Reason given"}><textarea required rows={3} maxLength={2000} value={reason} disabled={disabled} onChange={(event) => setReason(event.target.value)} className={inputClass} /></Field>}
          {decision !== "" && decision !== "QUERY" && <Field label="Insurer reference (optional)"><input value={reference} maxLength={120} disabled={disabled} onChange={(event) => setReference(event.target.value)} className={inputClass} /></Field>}
          {emailsPatient && (noEmail
            ? <p className="text-[11px] text-amber-700">The patient will not be emailed: {noEmail}. The decision is still recorded.</p>
            : <p className="text-[11px] text-muted">{decision === "APPROVED" ? "An approval email" : "A rejection notice asking the patient to pay the hospital bill"} goes to {detail.patientEmail} as soon as you confirm.</p>)}
          <button type="submit" disabled={disabled || !decision} className={primaryClass}>{emailsPatient && !noEmail ? "Send Email & Notify Patient" : "Confirm Decision"}</button>
        </Box>
      </form>
    </>
  );
}

function QueryReplyForm({ detail, disabled, run }: ActionProps) {
  const [to, setTo] = useState(detail.suggestedRecipients.insurer);
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const files = detail.files.filter((file) => file.stored && !file.hidden);
  return (
    <Box title="Reply to the query" tone="amber">
      <p className="whitespace-pre-wrap break-words text-xs text-muted">{detail.data.insurer?.queryNote}</p>
      <Field label="Insurer email"><input type="email" value={to} disabled={disabled} onChange={(event) => setTo(event.target.value)} className={inputClass} /></Field>
      <Field label="Reply"><textarea rows={3} maxLength={2000} value={note} disabled={disabled} onChange={(event) => setNote(event.target.value)} className={inputClass} /></Field>
      {files.length > 0 && (
        <fieldset className="max-h-28 space-y-1 overflow-y-auto">
          <legend className="mb-1 text-xs font-medium text-muted">Attach documents (upload new ones on the left first)</legend>
          {files.map((file) => (
            <label key={file._id} className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={selected.includes(file._id)} disabled={disabled} onChange={(event) => setSelected((previous) => event.target.checked ? [...previous, file._id] : previous.filter((id) => id !== file._id))} className="accent-gold" />
              <span className="break-all">{fileKindLabels[file.kind]} · {file.originalName}</span>
              {file.idCard && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">Government ID</span>}
            </label>
          ))}
        </fieldset>
      )}
      <SendButtons detail={detail} disabled={disabled || !note.trim()} sendLabel="Send Email & Reply to Query" manualLabel="Mark Reply Sent" onSend={(send) => {
        void run("queryReply", { to: to.trim(), send, note: note.trim(), fileIds: selected }, send ? "Reply sent to the insurer." : "Reply marked as sent.");
      }} />
    </Box>
  );
}

function InsurerActions(props: ActionProps) {
  const { detail, canEdit, disabled, run } = props;
  const insurer = detail.data.insurer;
  const state = insurer?.state ?? "NOT_SUBMITTED";
  const editable = canEdit && !detail.closed;
  return (
    <>
      {insurer && state !== "NOT_SUBMITTED" && (
        <Box title={`Claim status: ${detail.stages[2].label}`}>
          <Facts items={[
            ["Submitted", insurer.submittedAt ? `${formatDateTime(insurer.submittedAt)}${insurer.method === "MANUAL" ? " (manual)" : insurer.method === "LEGACY" ? " (earlier workflow)" : ""}` : undefined],
            ["Sent to", insurer.submittedTo],
            ["Claimed", formatAmount(insurer.claimedAmount)],
            ["Approved", formatAmount(insurer.approvedAmount)],
            ["Insurer reference", insurer.reference],
            ["Reason", insurer.reason],
          ]} />
        </Box>
      )}
      <Notice {...props} kind="approval" />
      <Notice {...props} kind="rejection" />
      {editable && state === "NOT_SUBMITTED" && <SubmitForm {...props} />}
      {editable && state === "QUERY" && <QueryReplyForm {...props} />}
      {editable && (state === "SUBMITTED" || state === "QUERY" || state === "REPLIED") && <DecisionForm key={insurer?.suggestion?.at ?? state} {...props} />}
      {editable && state === "REJECTED" && (
        <button type="button" disabled={disabled} className={secondaryClass} onClick={async () => { if (await confirmDialog({ title: "Reopen this rejected claim?", message: "It can then be submitted to the insurer again.", confirmLabel: "Reopen Claim" })) void run("resubmit", {}, "Claim reopened for resubmission."); }}>
          <RefreshCw size={13} /> Reopen for Resubmission
        </button>
      )}
      {insurer?.history && insurer.history.length > 0 && (
        <Box title="Query and reply history">
          <ol className="space-y-1.5">
            {insurer.history.map((entry, index) => (
              <li key={index} className="text-xs text-muted"><span className="font-medium">{entry.event}</span> <span className="text-[11px] text-muted-dim">{formatDateTime(entry.at)}</span>{entry.note && <span className="block break-words text-[11px] text-muted">{entry.note}</span>}</li>
            ))}
          </ol>
        </Box>
      )}
    </>
  );
}

function PaymentActions({ detail, disabled, canEdit, run, current }: ActionProps & { current: Record<string, string> }) {
  const { insurer, payment } = detail.data;
  const state = insurer?.state ?? "NOT_SUBMITTED";
  // Until the operator types, the form follows what is recorded or was read from the payment advice.
  const [typedAmount, setAmount] = useState<string | null>(null);
  const [typedUtr, setUtr] = useState<string | null>(null);
  const [typedPaidOn, setPaidOn] = useState<string | null>(null);
  const amount = typedAmount ?? String(payment?.amount ?? current.settledAmount ?? insurer?.approvedAmount ?? "");
  const utr = typedUtr ?? payment?.utr ?? current.utr ?? "";
  const paidOn = typedPaidOn ?? payment?.paidOn ?? current.settlementDate ?? new Date().toISOString().slice(0, 10);
  /** A recorded payment is shown as done; its form opens only to correct it. */
  const [editing, setEditing] = useState(false);

  if (state === "REJECTED") {
    return <Box title="Moved to patient pay" tone="rose"><p className="text-xs text-muted">The insurer rejected the claim, so no payout is expected. Continue with the Denial and Collect stages.</p></Box>;
  }
  if (state !== "APPROVED" && state !== "PARTIAL") {
    return <Box title="Waiting for a decision"><p className="text-xs text-muted">Payment can be recorded after the insurer approves the claim (stage 3).</p></Box>;
  }
  const editable = canEdit && !detail.closed;
  return (
    <>
      <Box title={payment ? "Payment Recorded ✓" : "Awaiting payment"} tone={payment ? "emerald" : "slate"}>
        <Facts items={[["Approved", formatAmount(insurer?.approvedAmount)], ["Paid", formatAmount(payment?.amount)], ["UTR", payment?.utr], ["Paid on", payment?.paidOn]]} />
        {payment && editable && !editing && <button type="button" disabled={disabled} onClick={() => setEditing(true)} className={secondaryClass}><Pencil size={12} /> Edit / Correct</button>}
      </Box>
      {editable && !payment && <PaymentRequest detail={detail} disabled={disabled} run={run} />}
      {editable && (!payment || editing) && (
        <form onSubmit={(event) => {
          event.preventDefault();
          void run("recordPayment", { amount: toAmount(amount), utr: utr.trim(), paidOn }, payment ? "Payment updated." : "Insurer payment recorded.").then((done) => done && setEditing(false));
        }}>
          <Box title={payment ? "Correct the payment" : "Record the insurer's payment"}>
            <Field label="Amount received (INR)"><input required inputMode="decimal" value={amount} disabled={disabled} onChange={(event) => setAmount(event.target.value)} className={inputClass} /></Field>
            <Field label="UTR / transaction reference"><input required minLength={3} maxLength={80} value={utr} disabled={disabled} onChange={(event) => setUtr(event.target.value)} className={inputClass} /></Field>
            <Field label="Payment date"><input required type="date" value={paidOn} disabled={disabled} onChange={(event) => setPaidOn(event.target.value)} className={inputClass} /></Field>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={disabled || !toAmount(amount)} className={primaryClass}>{payment ? "Update Payment" : "Record Payment"}</button>
              {payment && <button type="button" disabled={disabled} onClick={() => { setEditing(false); setAmount(null); setUtr(null); setPaidOn(null); }} className={secondaryClass}>Cancel</button>}
            </div>
          </Box>
        </form>
      )}
    </>
  );
}

/** Asks the insurer to pay an approved claim, and again later as a follow-up. */
function PaymentRequest({ detail, disabled, run }: Pick<ActionProps, "detail" | "disabled" | "run">) {
  const last = detail.data.paymentRequest;
  const known = last?.requestedTo ?? detail.data.insurer?.submittedTo ?? detail.suggestedRecipients.insurer;
  const [to, setTo] = useState(known);
  const blocker = gmailBlocker(detail);
  return (
    <Box title="Payment from the insurer">
      {!known && <Field label="Insurer email"><input type="email" value={to} disabled={disabled} onChange={(event) => setTo(event.target.value)} placeholder="claims@insurer.example" className={inputClass} /></Field>}
      <p className="text-[11px] text-muted">Asks {known || "the insurer"} to release the payment and send the payment advice / settlement sheet with the UTR number.</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={disabled || Boolean(blocker) || !to.trim()} title={blocker} onClick={() => void run("requestPayment", { to: to.trim() }, last ? "Follow-up sent to the insurer." : "Payment request sent to the insurer.")} className={secondaryClass}>
          <Send size={13} /> {last ? "Send Follow-up" : "Request Payment"}
        </button>
        {last && <span className="text-[11px] text-muted">Last requested on {formatDateTime(last.requestedAt)}</span>}
      </div>
      {blocker && <p className="text-[11px] text-amber-700">{blocker}</p>}
    </Box>
  );
}

function DenialActions(props: ActionProps) {
  const { detail, disabled, canEdit, run } = props;
  const { insurer, denial } = detail.data;
  const [to, setTo] = useState(denial?.notifiedTo ?? detail.patientEmail ?? "");
  const [payable, setPayable] = useState(String(detail.patientBalance ?? ""));
  const [editing, setEditing] = useState(false);

  if (insurer?.state !== "REJECTED" && insurer?.state !== "PARTIAL") {
    return <Box title="Not applicable"><p className="text-xs text-muted">This stage is used only when the insurer rejects all or part of the claim.</p></Box>;
  }
  return (
    <>
      <Box title={insurer.state === "REJECTED" ? "Claim rejected" : "Claim partly rejected"} tone="rose">
        <Facts items={[
          ["Reason", insurer.reason],
          ["Payable by patient", formatAmount(detail.patientBalance)],
          ["Claimed", formatAmount(insurer.claimedAmount)],
          ["Approved", formatAmount(insurer.approvedAmount)],
          ["Patient notified", denial?.notifiedAt ? `${formatDateTime(denial.notifiedAt)}${denial.method === "MANUAL" ? " (manual)" : ""}` : undefined],
          ["Notified at", denial?.notifiedTo],
        ]} />
      </Box>
      <Notice {...props} kind="rejection" />
      {canEdit && !detail.closed && denial?.notifiedAt && !editing && (
        <Box title="Patient Notified ✓" tone="emerald">
          <button type="button" disabled={disabled} onClick={() => setEditing(true)} className={secondaryClass}><Pencil size={12} /> Edit / Correct</button>
        </Box>
      )}
      {canEdit && !detail.closed && (!denial?.notifiedAt || editing) && (
        <Box title={denial?.notifiedAt ? "Correct and send the notice again" : "Notify the patient"}>
          <Field label="Patient email"><input type="email" value={to} disabled={disabled} onChange={(event) => setTo(event.target.value)} className={inputClass} /></Field>
          <Field label="Amount payable by patient (INR)"><input inputMode="decimal" value={payable} disabled={disabled} onChange={(event) => setPayable(event.target.value)} className={inputClass} /></Field>
          <SendButtons detail={detail} disabled={disabled || toAmount(payable) === undefined} sendLabel={denial?.notifiedAt ? "Update & Re-send Notice" : "Send Email & Notify Patient"} manualLabel={denial?.notifiedAt ? "Update Notice Record" : "Mark as Notified"} onSend={(send) => {
            void run("notifyDenial", { to: to.trim(), send, payableAmount: toAmount(payable) }, send ? "Patient notified by email." : "Patient marked as notified.").then((done) => done && setEditing(false));
          }} />
          {editing && <button type="button" disabled={disabled} onClick={() => setEditing(false)} className={secondaryClass}>Cancel</button>}
        </Box>
      )}
    </>
  );
}

/** Payment advice and receipts are attached to the settlement email unless unticked; so is anything added here. */
const settlementKinds: FileKind[] = ["PAYMENT_ADVICE", "RECEIPT"];

function CollectActions(props: ActionProps) {
  const { detail, disabled, canEdit, run, onAttach } = props;
  const { insurer, payment, denial, collection } = detail.data;
  const state = insurer?.state ?? "NOT_SUBMITTED";
  const [patientAmount, setPatientAmount] = useState(String(detail.patientBalance ?? ""));
  const [receiptNo, setReceiptNo] = useState("");
  const [notes, setNotes] = useState("");
  const [known] = useState(() => new Set(detail.files.map((file) => file._id)));
  const [choice, setChoice] = useState<Record<string, boolean>>({});
  const settlementFiles = detail.files.filter((file) => (file.stage === 4 || file.stage === 6) && file.stored && !file.hidden);
  const attached = (file: JourneyFile) => choice[file._id] ?? (settlementKinds.includes(file.kind) || !known.has(file._id));
  const sentFiles = detail.files.filter((file) => collection?.noticeFileIds?.includes(file._id)).map((file) => file.originalName).join(", ");

  if (collection) {
    return (
      <>
        <Box title={collection.outcome === "SETTLED_INSURANCE" ? "Settled via Insurance" : "Collected from Patient"} tone="emerald">
          <Facts items={[["Insurer paid", formatAmount(collection.insuranceAmount)], ["UTR", collection.utr], ["Collected from patient", formatAmount(collection.patientAmount)], ["Receipt", collection.receiptNo], ["Completed", formatDateTime(collection.at)], ["Notes", collection.notes], ["Attached to email", sentFiles]]} />
        </Box>
        <Notice {...props} kind="settlement" />
      </>
    );
  }
  if (detail.closed) return <Box title="Claim closed" tone="emerald"><p className="text-xs text-muted">This claim was closed in the earlier workflow.</p></Box>;

  const waiting = state !== "APPROVED" && state !== "PARTIAL" && state !== "REJECTED"
    ? "Record the insurer's decision first (stage 3)."
    : state !== "REJECTED" && !payment
      ? "Record the insurer's payment and UTR first (stage 4)."
      : state !== "APPROVED" && !denial?.notifiedAt
        ? "Notify the patient of the denial first (stage 5)."
        : "";
  const collected = toAmount(patientAmount) ?? 0;
  const emailsPatient = state === "APPROVED" && !gmailBlocker(detail) && Boolean(detail.patientEmail);
  return (
    <>
      <Box title="Pending Collection">
        <Facts items={[["Insurer paid", formatAmount(payment?.amount)], ["UTR", payment?.utr], ["Patient balance", formatAmount(detail.patientBalance)]]} />
        {waiting && <p className="text-xs text-amber-700">{waiting}</p>}
      </Box>
      {canEdit && !waiting && (
        <form onSubmit={async (event) => {
          event.preventDefault();
          // Closing without an email is still asked about; the emailing button says what it does.
          if (!emailsPatient && !await confirmDialog({ title: "Mark this claim as collected and close it?", message: "The claim is closed and moves to Completed.", confirmLabel: "Close Claim" })) return;
          void run("markCollected", {
            ...(toAmount(patientAmount) !== undefined ? { patientAmount: toAmount(patientAmount) } : {}),
            ...(receiptNo.trim() ? { receiptNo: receiptNo.trim() } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
            ...(emailsPatient ? { noticeFileIds: settlementFiles.filter(attached).map((file) => file._id) } : {}),
          }, "Collection recorded. The claim is closed.");
        }}>
          <Box title="Complete the collection">
            <Field label={state === "APPROVED" ? "Co-payment collected from patient (INR, optional)" : "Amount collected from patient (INR)"}><input required={state !== "APPROVED"} inputMode="decimal" value={patientAmount} disabled={disabled} onChange={(event) => setPatientAmount(event.target.value)} className={inputClass} /></Field>
            <Field label="Receipt number"><input required={collected > 0} maxLength={80} value={receiptNo} disabled={disabled} onChange={(event) => setReceiptNo(event.target.value)} className={inputClass} /></Field>
            <Field label="Notes"><textarea rows={2} maxLength={2000} value={notes} disabled={disabled} onChange={(event) => setNotes(event.target.value)} className={inputClass} /></Field>
            {emailsPatient && (
              <fieldset className="space-y-1 rounded-lg border border-line bg-surface-2 p-2.5">
                <legend className="px-1 text-xs font-medium text-muted">Attach documents to email:</legend>
                {settlementFiles.map((file) => (
                  <label key={file._id} className={`flex items-center gap-2 text-xs ${attached(file) ? "text-ink" : "text-muted-dim"}`}>
                    <input type="checkbox" checked={attached(file)} disabled={disabled} onChange={(event) => setChoice((previous) => ({ ...previous, [file._id]: event.target.checked }))} className="accent-gold" />
                    <span className="break-all">{file.originalName}</span>
                    <span className="shrink-0 text-[10px] text-muted-dim">{fileKindLabels[file.kind]} · stage {file.stage}</span>
                  </label>
                ))}
                {settlementFiles.length === 0 && <p className="text-[11px] text-muted">No settlement advice or receipt is uploaded yet.</p>}
                {onAttach && <button type="button" disabled={disabled} onClick={onAttach} className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-gold hover:underline disabled:opacity-50"><Paperclip size={12} /> + Attach / Browse file</button>}
              </fieldset>
            )}
            {emailsPatient && <p className="text-[11px] text-muted">Closes the claim and emails the settlement notice to {detail.patientEmail}.</p>}
            <button type="submit" disabled={disabled} className={primaryClass}>{emailsPatient ? "Send Email & Notify Patient" : state === "APPROVED" ? "Confirm Settlement" : "Mark Collected"}</button>
          </Box>
        </form>
      )}
    </>
  );
}

/** Who each stage's documents are expected from by email. */
const expectedFrom: Record<StageNumber, string> = { 1: "Patient", 2: "Clinical Team / Hospital", 3: "Insurer", 4: "Insurer", 5: "Insurer", 6: "Patient" };

/** The documents a stage waits for: its required ones, or the insurer's letter or payment advice once they are due. */
function expectedDocuments(detail: JourneyDetail, stage: StageNumber): FileKind[] {
  const { required } = stageSettings[stage];
  if (required.length) return required;
  const state = detail.data.insurer?.state ?? "NOT_SUBMITTED";
  if (stage === 3 && state !== "NOT_SUBMITTED") return ["INSURER_LETTER"];
  if (stage === 4 && (state === "APPROVED" || state === "PARTIAL")) return ["PAYMENT_ADVICE"];
  return [];
}

function RequiredDocuments({ detail, stage }: { detail: JourneyDetail; stage: StageNumber }) {
  const expected = expectedDocuments(detail, stage);
  if (expected.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Expected documents">
      {expected.map((kind) => {
        const files = detail.files.filter((file) => file.stage === stage && file.kind === kind);
        const verified = files.some((file) => file.verified);
        const byEmail = files.some((file) => file.source === "EMAIL");
        return (
          <li key={kind} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${verified ? "bg-emerald-50 text-emerald-800" : files.length ? "bg-sky-50 text-sky-800" : "bg-amber-50 text-amber-800"}`}>
            {verified && <CheckCircle2 size={11} />}
            {files.length === 0
              ? <>Pending: {fileKindLabels[kind]} · expected via email from {expectedFrom[stage]}</>
              : <>{fileKindLabels[kind]} · {byEmail ? "Received via email" : "Uploaded manually"}{verified ? " · verified" : ""}</>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The one request for every document a stage 1 or 2 still needs, shown next to Manual Upload. After the first
 * request it becomes a follow-up. Manual Upload stays as the backup for documents that come another way.
 */
export function DocumentRequest({ detail, stage, disabled, run, children }: Pick<ActionProps, "detail" | "disabled" | "run"> & { stage: StageNumber; children: ReactNode }) {
  const hospital = detail.data.hospital;
  const [to, setTo] = useState(hospital?.requestedTo ?? detail.suggestedRecipients.hospital);
  const needs = stage === 1 || stage === 2 ? documentNeeds(detail, stage) : null;
  const stageOneVerified = detail.stages[0].state === "VERIFIED";
  const open = needs !== null && needs.missing.length > 0 && !detail.closed && (stage === 1 ? !stageOneVerified : stageOneVerified);
  if (!open) return <div className="mt-3 flex flex-wrap justify-center gap-2">{children}</div>;

  const last = stage === 1 ? detail.data.patientRequest?.requestedAt : hospital?.requestedAt;
  const manual = stage === 2 && hospital?.method === "MANUAL";
  const blocker = gmailBlocker(detail) || (stage === 1 && !detail.patientEmail ? "Save the patient's email address (on the right) to send the request." : "") || (stage === 2 && !to.trim() ? "Enter the hospital records email." : "");
  const send = () => stage === 1
    ? run("requestPatient", {}, last ? "Follow-up sent to the patient." : "Request sent to the patient.")
    : run("requestHospital", { to: to.trim(), send: true }, last ? "Follow-up sent to the hospital." : "Request sent to the hospital.");
  return (
    <div className="mt-3 space-y-2 text-left">
      <p className="text-[11px] text-muted">Asks the {stage === 1 ? "patient" : "hospital"} for: <span className="font-medium text-ink">{listed(needs!.missing)}</span></p>
      {stage === 2 && <input type="email" aria-label="Hospital records email" value={to} disabled={disabled} onChange={(event) => setTo(event.target.value)} placeholder="records@hospital.example" className={inputClass} />}
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" disabled={disabled || Boolean(blocker)} title={blocker} onClick={() => void send()} className={primaryClass}><Send size={13} /> {last ? "Send Follow-up" : "Request via Email"}</button>
        {children}
      </div>
      {last && <p className="text-center text-[11px] text-muted">Last requested on {formatDateTime(last)}{manual ? " (recorded manually)" : ""}</p>}
      {stage === 2 && <p className="text-center"><button type="button" disabled={disabled} onClick={() => void run("requestHospital", { to: to.trim(), send: false }, "Marked as requested.")} className="text-[11px] text-muted underline hover:text-ink disabled:opacity-50">Asked another way? Mark as Requested</button></p>}
      {blocker && <p className="text-center text-[11px] text-amber-700">{blocker}</p>}
    </div>
  );
}

export function StageActions({ stage, current, ...props }: ActionProps & { stage: StageNumber; current: Record<string, string> }) {
  return (
    <div className="space-y-3">
      <RequiredDocuments detail={props.detail} stage={stage} />
      {stage === 1 && <PatientActions {...props} />}
      {stage === 2 && <HospitalActions {...props} current={current} />}
      {stage === 3 && <InsurerActions {...props} />}
      {stage === 4 && <PaymentActions {...props} current={current} />}
      {stage === 5 && <DenialActions {...props} />}
      {stage === 6 && <CollectActions {...props} />}
    </div>
  );
}
