import { useEffect, useRef, useState, type FormEvent } from "react";
import { axiosClient } from "../../api/axiosClient";
import { useAuth } from "../../context/AuthContext";
import type { ClaimDocument, UserRole, WorkflowStage } from "../../types";
import { workflowLabels, workflowStages } from "../../types";

const maximumFileSize = 10 * 1024 * 1024;
const allowedMimeTypes = ["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"];
const documentTypes: ClaimDocument["docType"][] = [
  "ID_PROOF",
  "POLICY_CARD",
  "CLINICAL_REPORT",
  "PRE_AUTH_LETTER",
  "DISCHARGE_SUMMARY",
  "FINAL_BILL",
  "OTHER",
];

const documentTypeLabels: Record<ClaimDocument["docType"], string> = {
  ID_PROOF: "ID Proof",
  POLICY_CARD: "Policy Card",
  CLINICAL_REPORT: "Clinical Report",
  PRE_AUTH_LETTER: "Pre-authorization Letter",
  DISCHARGE_SUMMARY: "Discharge Summary",
  FINAL_BILL: "Final Bill",
  OTHER: "Other",
};

const roleLabels: Record<UserRole, string> = {
  ADMIN: "Admin",
  FRONT_DESK: "Front Desk",
  CLINICAL: "Clinical",
  TPA_DESK: "TPA Desk",
};

function isDocumentType(value: string): value is ClaimDocument["docType"] {
  return documentTypes.some((type) => type === value);
}

function getDefaultDocumentType(stage: WorkflowStage, role?: UserRole): ClaimDocument["docType"] {
  switch (stage) {
    case "01_REGISTER": return "ID_PROOF";
    case "02_ASSESS_VERIFY": return "POLICY_CARD";
    case "03_PRE_AUTHORIZE": return role === "TPA_DESK" ? "PRE_AUTH_LETTER" : "CLINICAL_REPORT";
    case "04_TREAT_MONITOR": return "CLINICAL_REPORT";
    case "05_DISCHARGE": return role === "CLINICAL" ? "DISCHARGE_SUMMARY" : "FINAL_BILL";
    case "06_SUBMIT_CLAIM":
    case "07_SETTLE_CLOSE": return "OTHER";
  }
}

function formatFileSize(size: number): string {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentVault({
  caseId,
  stage,
  documents,
  onChanged,
}: {
  caseId: string;
  stage: WorkflowStage;
  documents: ClaimDocument[];
  onChanged: () => void;
}) {
  const { user } = useAuth();
  const [docType, setDocType] = useState<ClaimDocument["docType"]>(() => getDefaultDocumentType(stage, user?.role));
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busyDocumentId, setBusyDocumentId] = useState("");
  const [uploading, setUploading] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const hasIdProof = documents.some((document) => document.docType === "ID_PROOF");
  const hasPolicyCard = documents.some((document) => document.docType === "POLICY_CARD");

  useEffect(() => {
    setDocType(getDefaultDocumentType(stage, user?.role));
  }, [stage, user?.role]);

  async function upload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError("");
    if (!file) {
      setError("Choose a PDF or image to upload.");
      return;
    }
    if (file.size > maximumFileSize) {
      setError("Files must be 10 MB or smaller.");
      return;
    }
    if (!allowedMimeTypes.includes(file.type)) {
      setError("Only PDF, JPEG, PNG, GIF, and WebP files are supported.");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("docType", docType);
    setUploading(true);
    try {
      await axiosClient.post(`/claims/${caseId}/documents`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setFile(null);
      formRef.current?.reset();
      onChanged();
    } catch {
      setError("Upload failed. Check the file and try again.");
    } finally {
      setUploading(false);
    }
  }

  async function openDocument(document: ClaimDocument, mode: "view" | "download"): Promise<void> {
    const newWindow = mode === "view" ? window.open("about:blank", "_blank") : null;
    setBusyDocumentId(document._id);
    setError("");
    try {
      const { data } = await axiosClient.get<Blob>(
        `/claims/${caseId}/documents/${document._id}/file?inline=${mode === "view"}`,
        { responseType: "blob" },
      );
      const objectUrl = URL.createObjectURL(data);
      if (mode === "view" && newWindow) {
        newWindow.location.href = objectUrl;
      } else {
        newWindow?.close();
        const anchor = window.document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = document.originalName;
        anchor.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch {
      newWindow?.close();
      setError(`Unable to open ${document.originalName}.`);
    } finally {
      setBusyDocumentId("");
    }
  }

  async function deleteDocument(document: ClaimDocument): Promise<void> {
    if (!window.confirm(`Delete "${document.originalName}"?`)) return;
    setBusyDocumentId(document._id);
    setError("");
    try {
      await axiosClient.delete(`/claims/${caseId}/documents/${document._id}`);
      onChanged();
    } catch {
      setError(`Unable to delete ${document.originalName}.`);
    } finally {
      setBusyDocumentId("");
    }
  }

  const stageGroups = workflowStages
    .map((stage) => ({
      stage,
      documents: documents.filter((document) => document.stage === stage),
    }))
    .filter((group) => group.documents.length > 0);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-900">Document vault</h2>
      <p className="mt-1 text-sm text-slate-500">PDF and image files up to 10 MB, organized by workflow stage.</p>
      {stage === "01_REGISTER" && (
        <div aria-label="Registration document checklist" className="mt-3 flex flex-wrap gap-2">
          {([
            ["ID_PROOF", "ID Proof", hasIdProof],
            ["POLICY_CARD", "Policy Card", hasPolicyCard],
          ] as const).map(([type, label, uploaded]) => (
            <span key={type} className={`rounded-full px-3 py-1 text-xs font-medium ${uploaded ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
              {label}: {uploaded ? "Uploaded" : "Not uploaded"}
            </span>
          ))}
        </div>
      )}

      <form ref={formRef} onSubmit={(event) => void upload(event)} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end">
        <label className="block text-sm font-medium text-slate-700">
          Document type
          <select value={docType} onChange={(event) => {
            if (isDocumentType(event.target.value)) setDocType(event.target.value);
          }} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
            {documentTypes.map((value) => <option key={value} value={value}>{documentTypeLabels[value]}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-700">
          File
          <input type="file" accept="application/pdf,image/jpeg,image/png,image/gif,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="mt-1 block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2" />
        </label>
        <button
          disabled={uploading || !file}
          title={!file ? "Select a file before uploading." : undefined}
          aria-describedby={!file ? "document-upload-hint" : undefined}
          className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:bg-slate-400"
        >
          {uploading ? "Uploading Document…" : "Upload Document"}
        </button>
        {!file && (
          <p id="document-upload-hint" className="text-xs text-slate-500 sm:col-span-3">
            Select a PDF or image file to enable document upload.
          </p>
        )}
      </form>

      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      {stageGroups.length === 0 ? (
        <p className="mt-5 rounded-lg bg-slate-50 p-4 text-sm text-slate-500">No documents uploaded for this claim.</p>
      ) : (
        <div className="mt-5 space-y-5">
          {stageGroups.map(({ stage, documents: stageDocuments }) => (
            <section key={stage}>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">{workflowLabels[stage]}</h3>
              <div className="space-y-3">
                {Object.entries(documentTypeLabels).map(([type, typeLabel]) => {
                  const typedDocuments = stageDocuments.filter((document) => document.docType === type);
                  if (typedDocuments.length === 0) return null;
                  return (
                    <div key={type} className="rounded-lg border border-slate-100 p-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{typeLabel}</p>
                      <ul className="space-y-3">
                        {typedDocuments.map((document) => {
                          const uploader = typeof document.uploadedBy === "string" ? undefined : document.uploadedBy;
                          const busy = busyDocumentId === document._id;
                          return (
                            <li key={document._id} className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="break-all text-sm font-medium text-slate-800">{document.originalName}</p>
                                <p className="mt-1 text-xs text-slate-500">
                                  {uploader?.name ?? "Team member"}{uploader ? ` · ${roleLabels[uploader.role]}` : ""}
                                  {" · "}{new Date(document.uploadedAt).toLocaleString()} · {formatFileSize(document.size)}
                                </p>
                              </div>
                              <div className="flex shrink-0 gap-2">
                                <button type="button" disabled={busy} onClick={() => void openDocument(document, "view")} className="inline-flex cursor-pointer items-center rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-teal-600 hover:bg-teal-50 hover:text-teal-800 disabled:cursor-not-allowed disabled:opacity-50">View File</button>
                                <button type="button" disabled={busy} onClick={() => void openDocument(document, "download")} className="inline-flex cursor-pointer items-center rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-teal-600 hover:bg-teal-50 hover:text-teal-800 disabled:cursor-not-allowed disabled:opacity-50">Download File</button>
                                <button type="button" aria-label={`Delete ${document.originalName}`} disabled={busy} onClick={() => void deleteDocument(document)} className="inline-flex cursor-pointer items-center rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:border-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50">Delete File</button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
