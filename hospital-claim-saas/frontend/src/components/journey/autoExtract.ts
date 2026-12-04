/** Reads documents as they arrive, in the browser, and fills the stage details from them. */
import { axiosClient } from "../../api/axiosClient";
import { stageSettings } from "../../data/journeyStages";
import { supportedTypes } from "../../lib/files";
import { extractFromDocument } from "../../lib/ocr/documentText";
import { stageValues } from "../../lib/ocr/stageMerge";
import type { JourneyDetail, JourneyFile } from "../../types/journey";

/** Kept as the text of a document with none, so that it is not read again and again. */
const noText = "(No text could be read from this document.)";
// A failing document is tried this many times by itself, a little apart.
const maximumTries = 3;
const retryAfter = 20_000;

const inProgress = new Map<string, Promise<void>>();
export interface FailedRead {
  journeyId: string;
  name: string;
  tries: number;
  at: number;
}

/** Documents that failed to read, by file. */
const failed = new Map<string, FailedRead>();

const due = (fileId: string): boolean => {
  const failure = failed.get(fileId);
  return !failure || (failure.tries < maximumTries && Date.now() - failure.at >= retryAfter);
};

/** Documents that have been given up on, for the operator to deal with. */
export const unreadable = (): FailedRead[] => [...failed.values()].filter((failure) => failure.tries >= maximumTries);
let queue: Promise<unknown> = Promise.resolve();

export interface ExtractionReport {
  journeyId: string;
  /** Documents still being read; 0 once the journey is done. */
  reading: number;
  read: number;
  filled: number;
  failed: string[];
  /** Why emails were taken back off this journey after their documents were read. */
  returned: string[];
}

const report = (detail: ExtractionReport): void => { window.dispatchEvent(new CustomEvent("journey-extraction", { detail })); };

/** Reads one document and keeps its text with the file. A document already being read is not read twice. */
export function readDocument(journeyId: string, file: JourneyFile, content?: Blob): Promise<void> {
  let pending = inProgress.get(file._id);
  if (!pending) {
    pending = (async () => {
      const { group, fieldKeys } = stageSettings[file.stage];
      const base = `/journeys/${journeyId}/files/${file._id}`;
      const blob = content ?? (await axiosClient.get<Blob>(base, { responseType: "blob" })).data;
      const result = await extractFromDocument(blob.type ? blob : new Blob([blob], { type: file.mimeType }), group);
      const fields = Object.fromEntries(Object.entries(result.fields).filter(([key, value]) => value && fieldKeys.includes(key)));
      await axiosClient.patch(base, { fields, rawText: result.rawText.slice(0, 30000) || noText });
      failed.delete(file._id);
    })().finally(() => inProgress.delete(file._id));
    inProgress.set(file._id, pending);
  }
  return pending;
}

/** Puts what the documents say into every stage this account may edit. Operators' own entries are left alone. */
async function fillStages(journeyId: string, first?: string): Promise<number> {
  const { data: detail } = await axiosClient.get<JourneyDetail>(`/journeys/${journeyId}`);
  const found = stageValues(detail, first);
  let filled = 0;
  for (const stage of detail.editableStages) {
    const saved = detail.data.fields?.[stage] ?? {};
    const manual = detail.data.manualFields?.[stage] ?? [];
    const unconfirmed = detail.data.autoFields?.[stage] ?? [];
    const changes = Object.fromEntries(Object.entries(found[stage]).filter(([key, value]) =>
      !manual.includes(key) && saved[key] !== value && (!saved[key] || unconfirmed.includes(key))));
    if (Object.keys(changes).length === 0) continue;
    await axiosClient.post(`/journeys/${journeyId}/stages/${stage}/autofill`, { fields: changes });
    filled += Object.keys(changes).length;
  }
  return filled;
}

/**
 * Emails filed only because their sender had one active patient are checked against what their documents say,
 * once all of them are read. Ones that point to someone else go back to Overview. Returns the reasons.
 */
async function checkProvisional(journeyId: string): Promise<string[]> {
  const { data: detail } = await axiosClient.get<JourneyDetail>(`/journeys/${journeyId}`);
  const returned: string[] = [];
  for (const email of detail.emails.filter((item) => item.provisional && item.stage && detail.editableStages.includes(item.stage))) {
    const files = detail.files.filter((file) => file.emailMessageId === email._id);
    // Wait for documents still to be read, unless they have been given up on.
    if (files.some((file) => !file.rawText && file.stored && !file.hidden && supportedTypes.includes(file.mimeType) && !unreadable().some((item) => item.name === file.originalName && item.journeyId === journeyId))) continue;
    const text = files.map((file) => file.rawText).join("\n").slice(0, 190000);
    const { data } = await axiosClient.post<{ status: string; reason?: string }>(`/gmail/emails/${email._id}/recheck`, { text });
    if (data.status === "returned" && data.reason) returned.push(data.reason);
  }
  return returned;
}

/** Reads every unread document on a journey, then fills its stages. Journeys are handled one at a time. */
export function extractJourney(journeyId: string, options: { retry?: boolean; first?: string } = {}): Promise<ExtractionReport> {
  const run = queue.then(async () => {
    const { data: detail } = await axiosClient.get<JourneyDetail>(`/journeys/${journeyId}`);
    const unread = detail.files.filter((file) => file.stored && !file.hidden && !file.rawText && supportedTypes.includes(file.mimeType) &&
      detail.editableStages.includes(file.stage) && (options.retry || due(file._id)));
    const result: ExtractionReport = { journeyId, reading: 0, read: 0, filled: 0, failed: [], returned: [] };
    for (const [index, file] of unread.entries()) {
      report({ ...result, reading: unread.length - index });
      try {
        await readDocument(journeyId, file);
        result.read += 1;
      } catch {
        failed.set(file._id, { journeyId, name: file.originalName, tries: (failed.get(file._id)?.tries ?? 0) + 1, at: Date.now() });
        result.failed.push(file.originalName);
      }
    }
    try {
      result.returned = await checkProvisional(journeyId);
      result.filled = await fillStages(journeyId, options.first);
    } finally {
      report(result);
    }
    if (result.read || result.filled || result.returned.length) window.dispatchEvent(new CustomEvent("claims-updated"));
    if (result.returned.length) window.dispatchEvent(new CustomEvent("mail-updated"));
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Reads whatever has arrived on any journey. */
export async function extractWaiting(): Promise<void> {
  const { data } = await axiosClient.get<Array<{ journeyId: string; fileIds: string[] }>>("/journeys/unread-documents");
  for (const { journeyId, fileIds } of data) {
    if (!fileIds.some(due)) continue;
    await extractJourney(journeyId).catch(() => undefined);
  }
}
