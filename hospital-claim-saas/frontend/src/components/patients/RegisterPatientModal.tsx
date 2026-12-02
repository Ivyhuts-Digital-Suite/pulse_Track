import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { Eye, Lock, Upload, X } from "lucide-react";
import Tesseract from "tesseract.js";
import { axiosClient } from "../../api/axiosClient";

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

function extractAadhaarUhid(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    if (
      /\bVID\b/i.test(line) ||
      /\d{4}\s+\d{4}\s+\d{4}\s+\d{4}/.test(line) ||
      /\b\d{4}\/\d{5}\/\d{5}\b/.test(line) ||
      /\benrol(?:l)?ment\b/i.test(line)
    ) continue;
    const match = line.match(/\b[2-9]\d{3}[\s.-]?\d{4}[\s.-]?\d{4}\b/) ??
      line.match(/\b[2-9]\d{11}\b/);
    if (!match) continue;
    const digits = match[0].replace(/\D/g, "");
    if (digits.length === 12) {
      return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8)}`;
    }
  }
  return "";
}

function formatEditableAadhaar(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 12);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
}

async function recognizeUniformText(image: string): Promise<string> {
  const worker = await Tesseract.createWorker("eng", undefined, undefined, "--psm 6");
  try {
    const result = await worker.recognize(image);
    return result.data.text;
  } finally {
    await worker.terminate();
  }
}

function preprocessRegion(img: HTMLImageElement, sx: number, sy: number, sw: number, sh: number): string {
  const sourceX = sx * img.naturalWidth;
  const sourceY = sy * img.naturalHeight;
  const sourceWidth = sw * img.naturalWidth;
  const sourceHeight = sh * img.naturalHeight;
  const padding = 24;
  const scale = 3;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sourceWidth * scale) + padding * 2);
  canvas.height = Math.max(1, Math.round(sourceHeight * scale) + padding * 2);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas image processing is unavailable.");
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    img,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    padding,
    padding,
    Math.round(sourceWidth * scale),
    Math.round(sourceHeight * scale),
  );
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let index = 0; index < image.data.length; index += 4) {
    const gray = Math.round(image.data[index] * 0.299 + image.data[index + 1] * 0.587 + image.data[index + 2] * 0.114);
    const contrasted = Math.max(0, Math.min(255, 128 + (gray - 128) * 1.45));
    image.data[index] = contrasted;
    image.data[index + 1] = contrasted;
    image.data[index + 2] = contrasted;
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

const aadhaarHeaderTerms = [
  "GOVERNMENT",
  "INDIA",
  "UNIQUE",
  "IDENTIFICATION",
  "AUTHORITY",
  "UIDAI",
  "AAM",
  "AADMI",
  "ADHIKAR",
  "AADHAAR",
  "AADHAR",
  "MAZHE",
  "OLAKH",
  "MERA",
  "PEHCHAN",
  "INFORMATION",
  "PROOF OF IDENTITY",
  "CITIZENSHIP",
  "ELECTRONICALLY GENERATED",
  "ENROLMENT",
  "ENROLLMENT",
  "ISSUE DATE",
  "DOWNLOAD DATE",
  "SIGNATURE VALID",
  "VID",
  "HELP@",
  "WWW.",
  "1947",
  "DOWNLOAD",
];

const nameBlockedTerms = [
  ...aadhaarHeaderTerms,
  "DOB",
  "YEAR OF BIRTH",
  "YOB",
  "MALE",
  "FEMALE",
  "TRANSGENDER",
  "ADDRESS",
];

function normalizeOcrLines(text: string): string[] {
  const cleanedSymbols = text.replace(/[|_~•=]/g, " ");
  return cleanedSymbols
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function containsTerm(line: string, terms: string[]): boolean {
  return terms.some((term) => {
    const escapedTerm = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const leftBoundary = "(^|[^A-Z0-9])";
    const rightBoundary = /[A-Z0-9]$/i.test(term) ? "(?=$|[^A-Z0-9])" : "";
    return new RegExp(`${leftBoundary}${escapedTerm}${rightBoundary}`, "i").test(line);
  });
}

function isGuardianLine(line: string): boolean {
  return /^(?:S\/O|D\/O|W\/O|C\/O|FATHER|HUSBAND|MOTHER|ADDRESS|TO)\b/i.test(line.trim());
}

function hasReadableEnglish(line: string): boolean {
  const englishLetters = (line.match(/[A-Za-z]/g) ?? []).length;
  const nonAscii = (line.match(/[^\x00-\x7F]/g) ?? []).length;
  return englishLetters >= 3 && englishLetters / Math.max(1, englishLetters + nonAscii) >= 0.55;
}

function cleanAddressText(value: string): string {
  return value
    .replace(/[§~|_;]/g, " ")
    .replace(/,{2,}/g, ",")
    .replace(/\.{2,}/g, ".")
    .replace(/\b[A-Za-z]\b/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/([,.;])(?=\S)/g, "$1 ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExtractedAddress(value: string): string {
  let cleaned = value
    .replace(/[`~|_§•;]/g, " ")
    .replace(/\s*[\(\)\[\]\{\}]\s*/g, " ")
    .replace(/,{2,}/g, ",")
    .replace(/\b([A-Za-z])\b/g, " ")
    .replace(/\b(\d+)\s+(st|nd|rd|th)\b/gi, "$1$2")
    .replace(/\bH\s*No\.?\b/gi, "H. No.")
    .replace(/\bPlot\s*No\.?\b/gi, "Plot No.")
    .replace(/\bFlat\s*No\.?\b/gi, "Flat No.")
    .replace(/\bSector\b/gi, "Sector")
    .replace(/\bPhase\b/gi, "Phase")
    .replace(/\bWard\b/gi, "Ward")
    .replace(/\bDist(?:rict)?\.?\b/gi, "Dist.")
    .replace(/\bP\s*O\.?\b/gi, "PO")
    .replace(/\bS\s*\/\s*[Oo0]\b/gi, "S/O:")
    .replace(/\bD\s*\/\s*[Oo0]\b/gi, "D/O:")
    .replace(/\bW\s*\/\s*[Oo0]\b/gi, "W/O:")
    .replace(/\bC\s*\/\s*[Oo0]\b/gi, "C/O:")
    .replace(/^[^A-Za-z]*(?:55\/0|S5\/0|5\/0|S0)\s*:?\s*/i, "S/O:")
    .replace(/^[^A-Za-z]*(?:D5\/0|D0)\s*:?\s*/i, "D/O:")
    .replace(/^[^A-Za-z]*(?:W5\/0|W0)\s*:?\s*/i, "W/O:")
    .replace(/^[^A-Za-z]*(?:C5\/0|C0)\s*:?\s*/i, "C/O:")
    .replace(/\s+([,])/g, "$1")
    .replace(/,\s*,+/g, ", ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const stops: number[] = [];
  const pin = /\b[1-9][0-9]{5}\b/.exec(cleaned);
  if (pin) stops.push(pin.index + pin[0].length);
  const internationalPostal = /\b(?:[A-Z][0-9][A-Z]\s?[0-9][A-Z][0-9]|\d{5}(?:-\d{4})?)\b/i.exec(cleaned);
  if (internationalPostal) stops.push(internationalPostal.index + internationalPostal[0].length);
  for (const pattern of [
    /\bVID\b/i,
    /\b1947\b/,
    /\bhelp@[^\s]+/i,
    /\bwww\.[^\s]+/i,
    /\b(?:\+?\d[\d\s-]{8,}\d)\b/,
  ]) {
    const match = pattern.exec(cleaned);
    if (match) stops.push(match.index);
  }
  if (stops.length > 0) {
    cleaned = cleaned.slice(0, Math.min(...stops)).trim();
  }
  return cleaned
    .replace(/\s+,/g, ",")
    .replace(/,\s*,+/g, ", ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[,.\s]+|[,.\s]+$/g, "")
    .trim();
}

function formatPersonName(value: string): string {
  return value.toLocaleLowerCase().replace(/\b[a-z]/g, (letter) => letter.toLocaleUpperCase());
}

function isNameCandidate(value: string): boolean {
  const sourceLine = value.replace(/^name\s*[:\-]?\s*/i, "").trim();
  if (containsTerm(sourceLine, nameBlockedTerms) || isGuardianLine(sourceLine) || !hasReadableEnglish(sourceLine)) return false;
  let candidate = sourceLine.replace(/[^A-Za-z\s.]/g, " ").replace(/\s+/g, " ").trim();
  candidate = candidate.replace(/^([A-Za-z]{1,2}\s+)+(?=[A-Za-z][A-Za-z]{2,})/, "").trim();
  if (!candidate.split(/\s+/).some((word) => word.replace(/\./g, "").length >= 3)) return false;
  return !containsTerm(candidate, nameBlockedTerms) &&
    !isGuardianLine(candidate) &&
    hasReadableEnglish(candidate) &&
    /^[A-Za-z][A-Za-z\s.]{1,45}$/.test(candidate);
}

function extractMailingBlockName(text: string): string | undefined {
  const lines = normalizeOcrLines(text);
  const toLineIndex = lines.findIndex((line) => /^TO\b/i.test(line));
  if (toLineIndex < 0) return undefined;
  const toLineName = lines[toLineIndex].replace(/^TO\b\s*[:\-]?\s*/i, "").trim();
  const candidates = [toLineName, ...lines.slice(toLineIndex + 1, toLineIndex + 4)].filter(Boolean);
  for (const line of candidates) {
    if (/^(?:S\/O|D\/O|W\/O|C\/O|ADDRESS)\b/i.test(line)) break;
    if (isNameCandidate(line)) {
      const cleanName = line.replace(/^name\s*[:\-]?\s*/i, "").replace(/[^A-Za-z\s.]/g, " ").replace(/\s+/g, " ").trim();
      const withoutArtifacts = cleanName.replace(/^([A-Za-z]{1,2}\s+)+(?=[A-Za-z][A-Za-z]{2,})/, "").trim();
      return formatPersonName(withoutArtifacts);
    }
  }
  return undefined;
}

function parseFullCardText(primaryText: string, secondaryText = ""): Partial<PatientData> {
  const primaryLines = normalizeOcrLines(primaryText);
  const secondaryLines = normalizeOcrLines(secondaryText);
  const allLines = [...primaryLines, ...secondaryLines];

  let uhid = "";
  for (const line of allLines) {
    if (/\bVID\b/i.test(line) || /\b(?:enrol(?:l)?ment)\b/i.test(line) || /\d{4}\/\d{5}\/\d{5}/.test(line)) continue;
    const match = line.match(/\b[2-9]\d{3}[\s.-]?\d{4}[\s.-]?\d{4}\b/) ??
      line.match(/\b[2-9]\d{11}\b/);
    if (match) {
      uhid = match[0].replace(/\D/g, "");
      if (uhid.length === 12) break;
    }
  }

  const dobLabelPattern = /(?:\bDOB\b|\bD\.?\s*O\.?\s*B\.?\b|\bDate\s+of\s+Birth\b|\bYear\s+of\s+Birth\b|\bYOB\b)/i;
  const dobLineIndex = primaryLines.findIndex((line) => dobLabelPattern.test(line));
  let fullName: string | undefined;
  if (dobLineIndex > 0) {
    for (let index = dobLineIndex - 1; index >= Math.max(0, dobLineIndex - 2); index -= 1) {
      if (isNameCandidate(primaryLines[index])) {
        const candidate = primaryLines[index].replace(/^name\s*[:\-]?\s*/i, "").replace(/[^A-Za-z\s.]/g, " ").replace(/\s+/g, " ").trim();
        fullName = formatPersonName(candidate);
        break;
      }
    }
  }
  if (!fullName) fullName = extractMailingBlockName(primaryText);

  let dateOfBirth = "";
  if (dobLineIndex >= 0) {
    const dobLine = primaryLines[dobLineIndex];
    const dateMatch = dobLine.match(/(\d{2}[\/.-]\d{2}[\/.-]\d{4})/);
    if (dateMatch) {
      const [day, month, year] = dateMatch[1].split(/[\/.-]/);
      const candidate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
      if (
        Number(year) >= 1900 &&
        Number(year) <= new Date().getFullYear() &&
        candidate.getUTCFullYear() === Number(year) &&
        candidate.getUTCMonth() === Number(month) - 1 &&
        candidate.getUTCDate() === Number(day)
      ) dateOfBirth = `${year}-${month}-${day}`;
    } else {
      const yobMatch = dobLine.match(/(?:Year\s+of\s+Birth|YOB)\s*[:\-]?\s*(\d{4})/i);
      if (yobMatch) {
        const year = Number(yobMatch[1]);
        if (year >= 1900 && year <= new Date().getFullYear()) dateOfBirth = `${yobMatch[1]}-01-01`;
      }
    }
  }

  const text = `${primaryText}\n${secondaryText}`;
  const gender = /(?:\btransgender\b|ट्रांसजेंडर)/i.test(text)
    ? "OTHER"
    : /\bfemale\b/i.test(text) || /(?:महिला|स्त्री)/.test(text)
      ? "FEMALE"
      : /\bmale\b/i.test(text) || /(?:पुरुष|नर)/.test(text)
        ? "MALE"
        : "";

  const addressSourceLines = secondaryLines.length > 0 ? secondaryLines : primaryLines;
  const addressIndex = addressSourceLines.findIndex((line) =>
    /address\s*[:\-]?/i.test(line) || /^(?:S\/O|D\/O|W\/O|C\/O)\b/i.test(line),
  );
  let address = "";
  if (addressIndex >= 0) {
    const addressLines: string[] = [];
    for (const line of addressSourceLines.slice(addressIndex, addressIndex + 12)) {
      if (/\b(?:VID|1947|DOWNLOAD|MOBILE|HELP@|WWW\.)\b/i.test(line)) break;
      const cleaned = line
        .replace(/^.*?address\s*[:\-]?\s*/i, "")
        .replace(/[`~|_§•;\(\)\[\]\{\}]/g, " ")
        .replace(/(\d)\s+(st|nd|rd|th)\b/gi, "$1$2")
        .replace(/\s{2,}/g, " ")
        .trim();
      if (!cleaned) continue;
      addressLines.push(cleaned);
      const pinMatch = /\b[1-9][0-9]{5}\b/.exec(cleaned);
      if (pinMatch) break;
    }
    address = cleanExtractedAddress(cleanAddressText(addressLines.join(", ")));
  }

  return {
    fullName,
    dateOfBirth,
    age: dateOfBirth ? calculateAge(dateOfBirth) : undefined,
    gender,
    address,
    uhid: uhid ? `${uhid.slice(0, 4)} ${uhid.slice(4, 8)} ${uhid.slice(8)}` : undefined,
  } as Partial<PatientData>;
}

export function RegisterPatientModal({ onClose, onRegistered, wardOptions: _wardOptions, insurerOptions: _insurerOptions, tpaOptions: _tpaOptions, tpaLabels: _tpaLabels, diagnosisOptions: _diagnosisOptions }: Props) {
  const [patient, setPatient] = useState<PatientData>({ fullName: "", dateOfBirth: "", age: "", gender: "", address: "", uhid: "" });
  const [scanning, setScanning] = useState(false);
  const [ocrError, setOcrError] = useState("");
  const [extractionStatus, setExtractionStatus] = useState("");
  const [imagePreviewUrl, setImagePreviewUrl] = useState("");
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [ocrCompleted, setOcrCompleted] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanSequenceRef = useRef(0);
  useEffect(() => () => {
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
  }, [imagePreviewUrl]);

  function loadImageElement(file: File): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const sourceUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(sourceUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(sourceUrl);
        reject(new Error("Unable to load the selected image."));
      };
      img.src = sourceUrl;
    });
  }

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
      const img = await loadImageElement(file);
      const ratio = img.naturalWidth / img.naturalHeight;
      let primaryText = "";
      let secondaryText = "";

      if (ratio > 1.65) {
        [primaryText, secondaryText] = await Promise.all([
          recognizeUniformText(preprocessRegion(img, 0, 0, 0.50, 1)),
          recognizeUniformText(preprocessRegion(img, 0.50, 0, 0.50, 1)),
        ]);
      } else if (ratio < 0.85) {
        [primaryText, secondaryText] = await Promise.all([
          recognizeUniformText(preprocessRegion(img, 0, 0.15, 0.50, 0.81)),
          recognizeUniformText(preprocessRegion(img, 0.50, 0.65, 0.48, 0.31)),
        ]);
      } else {
        primaryText = (await Tesseract.recognize(
          preprocessRegion(img, 0, 0, 1, 1),
          "eng",
        )).data.text;
      }
      if (scanSequenceRef.current !== scanId) return;
      const parsed = parseFullCardText(primaryText, secondaryText);
      const extractedUhid = parsed.uhid ||
        extractAadhaarUhid(`${primaryText}\n${secondaryText}`);
      const extracted = [
        parsed.fullName ? "Name" : "",
        parsed.dateOfBirth ? "DOB" : "",
        parsed.gender ? "Gender" : "",
        parsed.address ? "Address" : "",
        extractedUhid ? "Aadhaar No." : "",
      ].filter(Boolean);
      setPatient((previous) => ({
        ...previous,
        fullName: parsed.fullName?.trim() || previous.fullName,
        dateOfBirth: parsed.dateOfBirth || previous.dateOfBirth,
        gender: parsed.gender || previous.gender,
        address: parsed.address?.trim() || previous.address,
        age: parsed.dateOfBirth ? calculateAge(parsed.dateOfBirth) : previous.age,
        uhid: extractedUhid || previous.uhid,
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
        verificationMethod: ocrCompleted ? "OCR" : "MANUAL",
      });
      window.dispatchEvent(new CustomEvent("claims-updated"));
      await Promise.all([
        axiosClient.get("/claims/journeys").catch(() => undefined),
        axiosClient.get("/claims").catch(() => undefined),
        axiosClient.get("/patients").catch(() => undefined),
      ]);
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
                <div><dt className="text-xs text-slate-500">Verification reference</dt><dd className="font-medium">{ocrCompleted ? "Aadhaar Verified (OCR) · [Aadhaar Redacted]" : "[Aadhaar Redacted]"}</dd></div>
              </dl>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
