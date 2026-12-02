import type { ClaimDocument } from "../types";

export const maximumFileSize = 4 * 1024 * 1024;
export const allowedMimeTypes = ["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"];

export const documentTypeLabels: Record<ClaimDocument["docType"], string> = {
  ID_PROOF: "ID Proof",
  POLICY_CARD: "Policy Card",
  CLINICAL_REPORT: "Clinical Report",
  PRE_AUTH_LETTER: "Pre-authorization Letter",
  DISCHARGE_SUMMARY: "Discharge Summary",
  FINAL_BILL: "Final Bill",
  OTHER: "Other",
};

export const documentTypes = Object.keys(documentTypeLabels) as ClaimDocument["docType"][];
