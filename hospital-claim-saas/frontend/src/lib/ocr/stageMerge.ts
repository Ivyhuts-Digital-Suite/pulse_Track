/** Combines what was read from all of a journey's documents into one set of details per stage. */
import { stageSettings } from "../../data/journeyStages";
import type { FileKind, JourneyDetail, JourneyFile, StageNumber } from "../../types/journey";
import { extractStageFields } from "./stageExtractors";

const stages: StageNumber[] = [1, 2, 3, 4, 5, 6];

/** Later stages also take details from the letters filed before them: payments, and for stage 5 a rejection. */
const earlierSources: Partial<Record<StageNumber, StageNumber[]>> = { 4: [3], 5: [3], 6: [4, 3] };
const paymentKeys = ["utr", "settledAmount", "deductions", "settlementDate"];

/** The kinds of document trusted first for a detail. */
function preferredKinds(stage: StageNumber, key: string): FileKind[] {
  if (stage === 1) return ["POLICY_CARD", "GOV_ID"];
  if (stage !== 2) return [];
  if (key === "diagnosis") return ["DIAGNOSIS_REPORT", "CLINICAL_NOTES"];
  if (key === "dischargeDate") return ["CLINICAL_NOTES"];
  return ["ITEMIZED_BILL"];
}

/** Whether an insurer's letter turns down all or part of a claim. */
function isRejection(text: string): boolean {
  if (extractStageFields("preauth", text).decisionStatus === "Denied") return true;
  const flat = text.replace(/\s+/g, " ").toLowerCase().replace(/not (?:been )?(?:rejected|denied)/g, "");
  return /partial(?:ly)?[ -](?:approv|reject|disallow)|\b(?:rejected|rejection|repudiat\w*|denied|denial)\b/.test(flat);
}

function read(file: JourneyFile, stage: StageNumber): Record<string, string> {
  const { group, fieldKeys } = stageSettings[stage];
  const own = file.stage === stage;
  if (!own && stage === 5 && !isRejection(file.rawText)) return {};
  const keys = own || stage === 5 ? fieldKeys : fieldKeys.filter((key) => paymentKeys.includes(key));
  const found: Record<string, string> = { ...extractStageFields(group, file.rawText) };
  // What was found at reading time also used the positions of words on the page.
  if (file.stage === stage) for (const [key, value] of Object.entries(file.fields)) if (value) found[key] = value;
  return Object.fromEntries(keys.filter((key) => found[key]).map((key) => [key, found[key]]));
}

/** @param first A document whose details win, for when the operator asks for it to be read again. */
export function stageValues(detail: JourneyDetail, first?: string): Record<StageNumber, Record<string, string>> {
  return merge(detail, first).values;
}

/** The name of the document each detail was read from, by stage. */
export function stageSources(detail: JourneyDetail): Record<StageNumber, Record<string, string>> {
  return merge(detail).sources;
}

function merge(detail: JourneyDetail, first?: string): { values: Record<StageNumber, Record<string, string>>; sources: Record<StageNumber, Record<string, string>> } {
  const result = {} as Record<StageNumber, Record<string, string>>;
  const origins = {} as Record<StageNumber, Record<string, string>>;
  const unchecked = new Set(detail.emails.filter((email) => email.provisional).map((email) => email._id));
  for (const stage of stages) {
    const sources = [stage, ...earlierSources[stage] ?? []];
    const documents = detail.files
      .filter((file) => sources.includes(file.stage) && file.stored && !file.hidden && file.rawText && !(file.emailMessageId && unchecked.has(file.emailMessageId)))
      // The stage's own documents lead, and among equals the newest has the last word.
      .sort((a, b) => sources.indexOf(a.stage) - sources.indexOf(b.stage) || b.uploadedAt.localeCompare(a.uploadedAt))
      .map((file) => ({ file, values: read(file, stage) }));
    const values: Record<string, string> = {};
    const names: Record<string, string> = {};
    for (const key of stageSettings[stage].fieldKeys) {
      const kinds = preferredKinds(stage, key);
      const rank = (file: JourneyFile): number => file._id === first ? -1 : kinds.includes(file.kind) ? kinds.indexOf(file.kind) : kinds.length;
      const best = documents.filter((item) => item.values[key]).sort((a, b) => rank(a.file) - rank(b.file))[0];
      if (best) {
        values[key] = best.values[key];
        names[key] = best.file.originalName;
      }
    }
    if (stage === 1 && documents.length > 0 && !values.patientName && detail.patientName !== "Unknown patient") values.patientName = detail.patientName;
    result[stage] = values;
    origins[stage] = names;
  }
  return { values: result, sources: origins };
}
