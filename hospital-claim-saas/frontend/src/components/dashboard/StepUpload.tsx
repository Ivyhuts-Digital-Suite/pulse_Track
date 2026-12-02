import { useState, type FormEvent } from "react";
import axios from "axios";
import { X } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import { allowedMimeTypes, documentTypeLabels, documentTypes, maximumFileSize } from "../../data/documents";
import type { ClaimDocument, StepDocument } from "../../types";

export function StepUpload({
  claimId,
  stepKey,
  heading,
  defaultType,
  documents,
  onUploaded,
  onClose,
}: {
  claimId: string;
  stepKey: string;
  heading: string;
  defaultType: ClaimDocument["docType"];
  documents: StepDocument[];
  onUploaded: (document: StepDocument) => void;
  onClose: () => void;
}) {
  const [docType, setDocType] = useState(defaultType);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);

  async function upload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = event.currentTarget;
    setError("");
    if (!file) return setError("Choose a PDF or image to upload.");
    if (file.size > maximumFileSize) return setError("Files must be 4 MB or smaller.");
    if (!allowedMimeTypes.includes(file.type)) return setError("Only PDF, JPEG, PNG, GIF, and WebP files are supported.");

    const data = new FormData();
    data.append("docType", docType);
    data.append("journeyStep", stepKey);
    data.append("file", file);
    setUploading(true);
    try {
      const response = await axiosClient.post<StepDocument>(`/claims/${claimId}/documents`, data, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setFile(null);
      form.reset();
      onUploaded(response.data);
    } catch (failure) {
      const message = axios.isAxiosError(failure) ? (failure.response?.data as { message?: string } | undefined)?.message : "";
      setError(message || "Upload failed. Check the file and try again.");
    } finally {
      setUploading(false);
    }
  }

  async function view(document: StepDocument): Promise<void> {
    const tab = window.open("about:blank", "_blank");
    setError("");
    try {
      const { data } = await axiosClient.get<Blob>(`/claims/${claimId}/documents/${document._id}/file?inline=true`, { responseType: "blob" });
      const url = URL.createObjectURL(data);
      if (tab) tab.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      tab?.close();
      setError(`Unable to open ${document.originalName}.`);
    }
  }

  return (
    <div className="border-t border-slate-200 bg-slate-50 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-800">Documents for {heading}</p>
        <button type="button" onClick={onClose} aria-label="Close upload" className="rounded p-1 text-slate-500 hover:bg-slate-200"><X size={14} /></button>
      </div>
      {documents.length > 0 && (
        <ul className="mt-1 space-y-1">
          {documents.map((document) => (
            <li key={document._id}><button type="button" onClick={() => void view(document)} className="text-left text-xs text-teal-800 underline">{document.originalName}</button></li>
          ))}
        </ul>
      )}
      <form onSubmit={(event) => void upload(event)} className="mt-2 flex flex-wrap items-center gap-2">
        <select aria-label="Document type" value={docType} onChange={(event) => setDocType(event.target.value as ClaimDocument["docType"])} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs">
          {documentTypes.map((type) => <option key={type} value={type}>{documentTypeLabels[type]}</option>)}
        </select>
        <input type="file" aria-label="File" accept={allowedMimeTypes.join(",")} onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="min-w-0 text-xs" />
        <button type="submit" disabled={uploading || !file} className="rounded-md bg-teal-700 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">{uploading ? "Uploading…" : "Upload"}</button>
        <span className="text-[11px] text-slate-500">PDF or image, up to 4 MB</span>
      </form>
      {error && <p role="alert" className="mt-1 text-xs text-rose-700">{error}</p>}
    </div>
  );
}
