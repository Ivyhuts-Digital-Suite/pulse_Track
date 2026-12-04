import { maskedId, maskIds } from "./gmail.compose";

export interface MailSubject {
  tag: string;
  patientName: string;
  uhid: string;
  policyNumber?: string;
  claimNumber?: string;
}

const money = (value: number): string => `INR ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value)}`;

function compose(subject: MailSubject, title: string, paragraphs: Array<string | undefined>) {
  const body = [...paragraphs.filter((item): item is string => item !== undefined), `Reference: ${subject.tag}. Please keep this reference in the subject when replying.`].join("\n\n");
  return {
    subject: maskIds(`[${subject.tag}] ${title}`, subject.uhid),
    body: maskIds(body, subject.uhid),
  };
}

const patientLines = (subject: MailSubject): string => [
  `Patient name: ${subject.patientName}`,
  subject.uhid ? `Patient ID: ${maskedId(subject.uhid)}` : "",
  subject.policyNumber ? `Policy number: ${subject.policyNumber}` : "",
  subject.claimNumber ? `Claim: ${subject.claimNumber}` : "",
].filter(Boolean).join("\n");

export function hospitalRequestMail(subject: MailSubject) {
  return compose(subject, `Documents required for ${subject.patientName}`, [
    "Dear Team,",
    "Please send the following documents for this patient so that the insurance claim can be prepared:",
    "1. Diagnosis reports\n2. Clinical notes\n3. Itemized hospital bill",
    patientLines(subject),
    "Regards,\nInsurance Desk",
  ]);
}

export function insurerSubmissionMail(subject: MailSubject, details: { claimedAmount: number; diagnosis?: string; documents: string[]; note?: string }) {
  const policy = subject.policyNumber ? ` - Policy ${subject.policyNumber}` : "";
  return compose(subject, `Cashless claim: ${subject.patientName}${policy}`, [
    "Dear Claims Team,",
    "Please find attached the claim documents for the patient below.",
    `${patientLines(subject)}\n${details.diagnosis ? `Diagnosis: ${details.diagnosis}\n` : ""}Claimed amount: ${money(details.claimedAmount)}`,
    `Documents attached:\n${details.documents.map((name) => `- ${name}`).join("\n") || "- None"}`,
    details.note,
    "Kindly confirm approval, or let us know if anything further is required.",
    "Regards,\nInsurance Desk",
  ]);
}

export function queryReplyMail(subject: MailSubject, note: string, documents: string[]) {
  return compose(subject, `Reply to query: ${subject.patientName}`, [
    "Dear Claims Team,",
    note,
    patientLines(subject),
    documents.length > 0 ? `Documents attached:\n${documents.map((name) => `- ${name}`).join("\n")}` : undefined,
    "Regards,\nInsurance Desk",
  ]);
}

export function approvalNoticeMail(subject: MailSubject, details: { approved?: number; claimed?: number; reference?: string }) {
  return compose(subject, "Your insurance claim has been approved", [
    `Dear ${subject.patientName},`,
    "Your insurance company has approved your hospital claim.",
    [
      subject.claimNumber ? `Claim: ${subject.claimNumber}` : "",
      details.claimed !== undefined ? `Claimed amount: ${money(details.claimed)}` : "",
      details.approved !== undefined ? `Approved by insurer: ${money(details.approved)}` : "",
      details.reference ? `Insurer reference: ${details.reference}` : "",
    ].filter(Boolean).join("\n"),
    "We will write to you again once the claim has been settled. Contact the hospital billing desk if you have questions.",
    "Regards,\nHospital Insurance Desk",
  ]);
}

export function settlementNoticeMail(subject: MailSubject, details: { paid?: number; utr?: string; patientPaid?: number; receiptNo?: string }) {
  return compose(subject, "Your insurance claim has been settled", [
    `Dear ${subject.patientName},`,
    "Your hospital claim has been settled by your insurance company.",
    [
      subject.claimNumber ? `Claim: ${subject.claimNumber}` : "",
      details.paid !== undefined ? `Paid by insurer: ${money(details.paid)}` : "",
      details.utr ? `Transaction reference: ${details.utr}` : "",
      details.patientPaid !== undefined ? `Collected from you: ${money(details.patientPaid)}` : "",
      details.receiptNo ? `Receipt number: ${details.receiptNo}` : "",
    ].filter(Boolean).join("\n"),
    "Thank you. Contact the hospital billing desk if you have questions.",
    "Regards,\nHospital Insurance Desk",
  ]);
}

export function denialNoticeMail(subject: MailSubject, details: { partial: boolean; reason: string; payable: number; approved?: number; claimed?: number }) {
  return compose(subject, details.partial ? "Your insurance claim was partly approved" : "Your insurance claim was not approved", [
    `Dear ${subject.patientName},`,
    details.partial
      ? "Your insurance company has approved only part of your hospital claim."
      : "Your insurance company has not approved your hospital claim.",
    `Reason given: ${details.reason}`,
    [
      subject.claimNumber ? `Claim: ${subject.claimNumber}` : "",
      details.claimed !== undefined ? `Claimed amount: ${money(details.claimed)}` : "",
      details.approved !== undefined ? `Approved by insurer: ${money(details.approved)}` : "",
      `Amount payable by you: ${money(details.payable)}`,
    ].filter(Boolean).join("\n"),
    "Please settle this amount directly with the hospital billing desk. Contact us if you have questions or wish to appeal.",
    "Regards,\nHospital Insurance Desk",
  ]);
}
