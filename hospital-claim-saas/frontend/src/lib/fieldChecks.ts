/** What a stage still needs before it can be saved, and details worth a second look before it is. */
import { stageFields, stageSettings } from "../data/journeyStages";
import { fileKindLabels, type JourneyDetail, type JourneyFile, type StageNumber } from "../types/journey";
import { extractStageFields } from "./ocr/stageExtractors";

const nameWords = (value: string): string[] => value.toLowerCase().replace(/[^a-z]+/g, " ").split(" ").filter((word) => word.length > 1);

/** Whether two ways of writing a name are the same person, allowing titles and extra words. */
export function sameName(first: string, second: string): boolean {
  const a = nameWords(first);
  const b = nameWords(second);
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length > 0 && shorter.every((word) => longer.includes(word));
}

const labelOf = (stage: StageNumber, key: string): string => stageFields(stage).find((field) => field.key === key)?.label ?? key;

/** Required documents with no stored copy on the stage, and required details left empty. */
export function missingFor(stage: StageNumber, detail: JourneyDetail, fields: Record<string, string>): { documents: string[]; fields: string[] } {
  const settings = stageSettings[stage];
  return {
    documents: settings.required
      .filter((kind) => !detail.files.some((file) => file.stage === stage && file.kind === kind && file.stored))
      .map((kind) => fileKindLabels[kind]),
    fields: settings.requiredFields.filter((key) => !fields[key]?.trim()).map((key) => labelOf(stage, key)),
  };
}

const amount = (value: string | undefined): number | null => {
  if (!value?.trim()) return null;
  const number = Number(value.replace(/,/g, ""));
  return Number.isFinite(number) ? number : Number.NaN;
};

const readable = (file: JourneyFile): boolean => file.stage > 0 && Boolean(file.rawText) && file.stored && !file.hidden;

/**
 * Details to look at again, by field. Nothing here stops a save: an empty required detail already does,
 * and the rest are reasons to compare with the document first.
 */
export function fieldWarnings(stage: StageNumber, fields: Record<string, string>, detail: JourneyDetail): Record<string, string> {
  const warnings: Record<string, string> = {};
  const warn = (key: string, message: string) => { warnings[key] ??= message; };
  for (const key of stageSettings[stage].requiredFields) if (!fields[key]?.trim()) warn(key, "Required, and nothing was read for it.");
  for (const key of stageSettings[stage].fieldKeys) {
    const field = stageFields(stage).find((item) => item.key === key);
    if (field?.kind === "amount" && fields[key]) {
      const value = amount(fields[key]);
      if (Number.isNaN(value)) warn(key, "This is not a number.");
      else if (value !== null && value <= 0) warn(key, "An amount of zero or less is unlikely.");
    }
  }
  const files = detail.files.filter((file) => file.stage === stage && readable(file));

  if (stage === 1) {
    const uhid = detail.uhid.replace(/\D/g, "");
    if (uhid && fields.memberId?.replace(/\D/g, "") === uhid) warn("memberId", "This is the Aadhaar number, used because no member ID was found.");
    if (fields.patientName && detail.patientName !== "Unknown patient" && !sameName(fields.patientName, detail.patientName)) {
      warn("patientName", `Differs from the registered patient, ${detail.patientName}.`);
    }
    const names: string[] = [];
    for (const file of files) {
      const found = extractStageFields("eligibility", file.rawText).patientName || file.fields.patientName;
      if (found && !names.some((name) => sameName(name, found))) names.push(found);
    }
    if (names.length > 1) warn("patientName", `The documents name different people: ${names.join(", ")}.`);
    const sum = amount(fields.sumInsured);
    const bill = amount(detail.data.fields?.["2"]?.finalBillAmount);
    if (sum && bill && sum < bill) warn("sumInsured", "Lower than the hospital bill, which is more than the cover.");
  }

  if (stage === 2) {
    const bill = amount(fields.finalBillAmount);
    const share = amount(fields.patientShare);
    if (bill && share && share > bill) {
      warn("patientShare", "More than the bill amount.");
      warn("finalBillAmount", "Less than the patient's share.");
    }
    const amounts: string[] = [];
    for (const file of files) {
      const found = extractStageFields("billing", file.rawText).finalBillAmount;
      if (found && !amounts.includes(found)) amounts.push(found);
    }
    if (amounts.length > 1) warn("finalBillAmount", `The documents show different amounts: ${amounts.join(", ")}.`);
    if (fields.dischargeDate && fields.dischargeDate > new Date().toISOString().slice(0, 10)) warn("dischargeDate", "This date is in the future.");
  }
  return warnings;
}

/** Tab names for a stage's documents, numbered when a type appears more than once. */
export function documentLabels(files: JourneyFile[]): Map<string, string> {
  const labels = new Map<string, string>();
  const total = (kind: string) => files.filter((file) => file.kind === kind).length;
  const seen = new Map<string, number>();
  for (const file of files) {
    const index = (seen.get(file.kind) ?? 0) + 1;
    seen.set(file.kind, index);
    labels.set(file._id, total(file.kind) > 1 ? `${fileKindLabels[file.kind]} ${index} of ${total(file.kind)}` : fileKindLabels[file.kind]);
  }
  return labels;
}
