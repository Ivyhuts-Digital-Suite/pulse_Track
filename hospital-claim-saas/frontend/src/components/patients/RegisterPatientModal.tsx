import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { Eye, Lock, Upload, X } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import { readAadhaarImage } from "../../lib/ocr/aadhaar";
import { loadImage } from "../../lib/ocr/imagePrep";

interface PatientData {
  fullName: string;
  dateOfBirth: string;
  age: string;
  gender: "MALE" | "FEMALE" | "OTHER" | "";
  address: string;
  uhid: string;
}

interface Props {
  onClose: () => void;
  onRegistered: () => void;
  wardOptions: string[];
  insurerOptions: string[];
  tpaOptions: string[];
  tpaLabels?: ReadonlyMap<string, string>;
  diagnosisOptions: string[];
}

function calculateAge(dateOfBirth: string): string {
  if (!dateOfBirth) return "";
  const dob = new Date(`${dateOfBirth}T00:00:00`);
  if (Number.isNaN(dob.getTime())) return "";
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  if (today.getMonth() < dob.getMonth() || (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate())) age -= 1;
  return String(Math.max(0, age));
}

function formatEditableAadhaar(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 12);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
}

export function RegisterPatientModal({ onClose, onRegistered, wardOptions: _wardOptions, insurerOptions: _insurerOptions, tpaOptions: _tpaOptions, tpaLabels: _tpaLabels, diagnosisOptions: _diagnosisOptions }: Props) {
  const [patient, setPatient] = useState<PatientData>({ fullName: "", dateOfBirth: "", age: "", gender: "", address: "", uhid: "" });
  const [scanning, setScanning] = useState(false);
  const [ocrError, setOcrError] = useState("");
  const [extractionStatus, setExtractionStatus] = useState("");
  const [imagePreviewUrl, setImagePreviewUrl] = useState("");
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [ocrCompleted, setOcrCompleted] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanSequenceRef = useRef(0);
  useEffect(() => () => {
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
  }, [imagePreviewUrl]);

  async function scanFile(file: File): Promise<void> {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setOcrError("Upload a JPG, PNG, or WEBP Aadhaar image.");
      return;
    }
    const scanId = ++scanSequenceRef.current;
    setImagePreviewUrl(URL.createObjectURL(file));
    setScanning(true);
    setOcrError("");
    setExtractionStatus("");
    setOcrCompleted(false);
    setPatient({ fullName: "", dateOfBirth: "", age: "", gender: "", address: "", uhid: "" });
    try {
      const card = await readAadhaarImage(await loadImage(file));
      if (scanSequenceRef.current !== scanId) return;
      const extracted = [
        card.fullName ? "Name" : "",
        card.dateOfBirth ? "DOB" : "",
        card.gender ? "Gender" : "",
        card.address ? "Address" : "",
        card.uhid ? (card.uhidChecked ? "Aadhaar No." : "Aadhaar No. (check digit failed, verify)") : "",
      ].filter(Boolean);
      setPatient((previous) => ({
        ...previous,
        fullName: card.fullName || previous.fullName,
        dateOfBirth: card.dateOfBirth || previous.dateOfBirth,
        gender: card.gender || previous.gender,
        address: card.address || previous.address,
        age: card.dateOfBirth ? calculateAge(card.dateOfBirth) : previous.age,
        uhid: card.uhid || previous.uhid,
      }));
      setExtractionStatus(extracted.length
        ? extracted.length >= 3 ? `Extracted: ${extracted.join(", ")}` : `Partial scan — extracted ${extracted.join(", ")}; please verify remaining fields`
        : "Partial scan — please verify remaining fields");
      setOcrCompleted(true);
    } catch {
      if (scanSequenceRef.current === scanId) setOcrError("Automatic Aadhaar scanning failed. You can enter the details manually.");
    } finally {
      if (scanSequenceRef.current === scanId) setScanning(false);
    }
  }

  function removeImage(): void {
    scanSequenceRef.current += 1;
    setScanning(false);
    setImagePreviewUrl("");
    setPatient({ fullName: "", dateOfBirth: "", age: "", gender: "", address: "", uhid: "" });
    setExtractionStatus("");
    setOcrCompleted(false);
    setOcrError("");
    setIsPreviewOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function chooseReplacementImage(): void {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file) void scanFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (file) void scanFile(file);
  }

  async function registerPatient(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!patient.uhid || patient.uhid.replace(/\D/g, "").length !== 12) {
      setError("Enter or extract a valid 12-digit Aadhaar number for the Patient UHID.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await axiosClient.post("/patients", {
        uhid: patient.uhid.replace(/\D/g, ""),
        fullName: patient.fullName.trim(),
        ...(patient.dateOfBirth ? { dateOfBirth: patient.dateOfBirth } : {}),
        ...(patient.age ? { age: Number(patient.age) } : {}),
        ...(patient.gender ? { gender: patient.gender } : {}),
        ...(patient.address ? { address: patient.address } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        verificationMethod: ocrCompleted ? "OCR" : "MANUAL",
      });
      window.dispatchEvent(new CustomEvent("claims-updated"));
      onRegistered();
      onClose();
    } catch (requestError) {
      setError("Unable to register the patient. Check the required fields and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-[2px]" onMouseDown={(event) => event.target === event.currentTarget && !submitting && onClose()}>
      <section role="dialog" aria-modal="true" className="my-auto w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Register New Patient</h2>
            <p className="mt-0.5 text-xs text-slate-500">Upload Aadhaar for instant OCR auto-fill or enter details manually</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={18} /></button>
        </div>
        <form onSubmit={(event) => void registerPatient(event)}>
          <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-12">
            <div onDragOver={(event) => event.preventDefault()} onDrop={handleDrop} className="flex h-full flex-col justify-between rounded-xl border border-slate-200/80 bg-slate-50/80 p-4 md:col-span-5">
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleFile} className="sr-only" />
              {imagePreviewUrl ? (
                <div>
                  <div className="rounded-lg border border-slate-200 bg-white p-2 shadow-sm">
                    <img src={imagePreviewUrl} alt="Uploaded Aadhaar preview" className="max-h-48 w-full rounded-md object-contain" />
                  </div>
                  <div className="mt-3 flex justify-center gap-2">
                    <button type="button" onClick={() => setIsPreviewOpen(true)} className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"><Eye size={14} /> Preview Full Image</button>
                    <button type="button" onClick={chooseReplacementImage} className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">Replace</button>
                    <button type="button" onClick={removeImage} className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">Remove</button>
                  </div>
                  <div className="mt-3 flex justify-center">
                    {scanning ? (
                      <p className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800"><span className="h-3 w-3 animate-spin rounded-full border-2 border-teal-600 border-t-transparent" />Scanning document...</p>
                    ) : ocrCompleted ? (
                      <p role="status" className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">✓ OCR Verified • {extractionStatus}</p>
                    ) : null}
                  </div>
                  {ocrError && <p className="mt-2 text-center text-xs text-amber-700">{ocrError}</p>}
                </div>
              ) : (
                <button type="button" onClick={chooseReplacementImage} className="cursor-pointer rounded-xl border-2 border-dashed border-teal-600/30 bg-white p-6 text-center transition hover:border-teal-600">
                  <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-700"><Upload size={22} /></span>
                  <span className="mt-3 block text-sm font-semibold text-slate-800">Upload Aadhaar Card</span>
                  <span className="mt-1 block text-xs text-slate-500">JPG, PNG, or WEBP • Auto-scans immediately</span>
                  <span className="mt-4 inline-flex rounded-full bg-teal-700 px-4 py-2 text-xs font-medium text-white">Browse File</span>
                </button>
              )}
              <p className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-400"><Lock size={12} /> Auto-fills patient profile • All fields remain editable</p>
            </div>
            <div className="space-y-4 md:col-span-7">
              <label className="block text-xs font-medium text-slate-700"><span className="mb-1 block">Full Name *</span><input required value={patient.fullName} onChange={(event) => setPatient((p) => ({ ...p, fullName: event.target.value }))} className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" /></label>
              <label className="block text-xs font-medium text-slate-700"><span className="mb-1 flex items-center justify-between"><span>Patient ID / UHID (Aadhaar Number) *</span><span className="font-normal text-slate-400">Auto-fetched or manual</span></span><input required maxLength={14} value={patient.uhid} onChange={(event) => setPatient((p) => ({ ...p, uhid: formatEditableAadhaar(event.target.value) }))} placeholder="XXXX XXXX XXXX" className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 font-mono text-sm tracking-wide text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" /></label>
              <div className="grid grid-cols-12 gap-3">
                <label className="col-span-5 block text-xs font-medium text-slate-700"><span className="mb-1 block">Date of Birth</span><input type="date" value={patient.dateOfBirth} onChange={(event) => { const value = event.target.value; setPatient((p) => ({ ...p, dateOfBirth: value, age: calculateAge(value) })); }} className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" /></label>
                <label className="col-span-3 block text-xs font-medium text-slate-700"><span className="mb-1 block">Age</span><span className="relative block"><input type="number" min="0" max="130" value={patient.age} onChange={(event) => setPatient((p) => ({ ...p, age: event.target.value }))} className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 pr-10 text-sm text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" /><span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">yrs</span></span></label>
                <label className="col-span-4 block text-xs font-medium text-slate-700"><span className="mb-1 block">Gender</span><select value={patient.gender} onChange={(event) => setPatient((p) => ({ ...p, gender: event.target.value as PatientData["gender"] }))} className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"><option value="">Select gender</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></select></label>
              </div>
              <label className="block text-xs font-medium text-slate-700"><span className="mb-1 block">Residential Address</span><textarea rows={2} value={patient.address} onChange={(event) => setPatient((p) => ({ ...p, address: event.target.value }))} className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" /></label>
              <label className="block text-xs font-medium text-slate-700"><span className="mb-1 flex items-center justify-between"><span>Patient Email</span><span className="font-normal text-slate-400">Optional · used for documents and notices</span></span><input type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="patient@example.com" className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" /></label>
              {error && <p className="text-sm text-red-600">{error}</p>}
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
            <p className="text-xs text-slate-500">ID Verification: <span className="font-medium text-slate-700">{ocrCompleted ? "Aadhaar Verified (OCR)" : "Manual Entry Mode"}</span></p>
            <div className="flex items-center gap-3">
              <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={submitting} className="flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-teal-800 disabled:opacity-60">{submitting ? "Registering…" : "Register Patient"} <span aria-hidden="true">✓</span></button>
            </div>
          </div>
        </form>
      </section>
      {isPreviewOpen && imagePreviewUrl && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4" onMouseDown={(event) => event.target === event.currentTarget && setIsPreviewOpen(false)}>
          <div className="relative grid max-h-full max-w-full gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
            <button type="button" aria-label="Close image preview" onClick={() => setIsPreviewOpen(false)} className="absolute -right-2 -top-2 z-10 rounded-full bg-white p-2 text-slate-700 shadow"><X size={18} /></button>
            <img src={imagePreviewUrl} alt="Full-size Aadhaar card preview" className="max-h-[85vh] max-w-[90vw] rounded-lg bg-white object-contain" />
            <section className="max-h-[85vh] overflow-y-auto rounded-xl bg-white p-4 text-slate-800">
              <h3 className="font-semibold">Extracted details</h3>
              <dl className="mt-3 space-y-3 text-sm">
                <div><dt className="text-xs text-slate-500">Full Name</dt><dd className="font-medium">{patient.fullName || "Not detected"}</dd></div>
                <div><dt className="text-xs text-slate-500">Date of Birth / Age</dt><dd className="font-medium">{patient.dateOfBirth || "Not detected"}{patient.age ? ` · ${patient.age} years` : ""}</dd></div>
                <div><dt className="text-xs text-slate-500">Gender</dt><dd className="font-medium">{patient.gender || "Not detected"}</dd></div>
                <div><dt className="text-xs text-slate-500">Address</dt><dd className="whitespace-pre-wrap font-medium">{patient.address || "Not detected"}</dd></div>
                <div><dt className="text-xs text-slate-500">Patient ID / UHID (Aadhaar Number)</dt><dd className="font-medium">{patient.uhid || "Not detected"}</dd></div>
              </dl>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
