/** Moves document content in and out of Google Drive. */
import { createHash } from "crypto";
import { maskIds } from "../gmail/gmail.compose";
import { driveGateway, driveTimeoutMs, DriveError, DriveNotConfiguredError, type DriveCopy, type DriveUpload } from "./drive.client";

type GoogleFailure = Error & {
  code?: unknown;
  status?: unknown;
  driveStep?: string;
  cause?: unknown;
  response?: { status?: number; data?: { error?: unknown } };
};

/**
 * One line on what went wrong: the error, Google's reason, the step, how long it ran and the file size.
 * Google's error object is not printed whole, since it carries the request and its credentials.
 */
function describe(error: unknown, startedAt: number, size?: number): string {
  if (!(error instanceof Error)) return String(error);
  const failure = error as GoogleFailure;
  const parts = [`${failure.name}: ${failure.message}`];
  if (failure.code !== undefined) parts.push(`code ${String(failure.code)}`);
  const status = failure.response?.status ?? failure.status;
  if (status !== undefined) parts.push(`HTTP ${String(status)}`);
  const reason = failure.response?.data?.error;
  if (reason) parts.push(`Google: ${typeof reason === "string" ? reason : JSON.stringify(reason).slice(0, 300)}`);
  if (failure.driveStep) parts.push(`while ${failure.driveStep}`);
  parts.push(`after ${Date.now() - startedAt} ms (limit ${driveTimeoutMs} ms per request)`);
  if (size !== undefined) parts.push(`file ${Math.round(size / 1024)} KB`);
  if (failure.cause instanceof Error) parts.push(`cause ${failure.cause.name}: ${failure.cause.message}`);
  return parts.join(" · ");
}

function failed(action: string, error: unknown, startedAt: number, size?: number): never {
  if (error instanceof DriveNotConfiguredError || error instanceof DriveError) throw error;
  console.error(`Google Drive ${action} failed: ${describe(error, startedAt, size)}`);
  throw new DriveError(`Google Drive could not ${action} the document. Check the Drive connection and try again.`);
}

/** Stores a document and confirms that Drive received exactly those bytes. */
export async function storeInDrive(file: DriveUpload): Promise<DriveCopy> {
  let copy: DriveCopy;
  const startedAt = Date.now();
  try {
    // Government ID numbers are kept out of file names, which show up in Drive listings and searches.
    copy = await driveGateway().upload({ ...file, name: maskIds(file.name) });
  } catch (error) {
    failed("save", error, startedAt, file.content.length);
  }
  if (copy.md5 && copy.md5 !== createHash("md5").update(file.content).digest("hex")) {
    await discardFromDrive([copy.id]);
    throw new DriveError("Google Drive did not receive the document intact. Try again.");
  }
  return copy;
}

export async function readFromDrive(id: string): Promise<Buffer | null> {
  const startedAt = Date.now();
  try {
    return await driveGateway().download(id);
  } catch (error) {
    failed("open", error, startedAt);
  }
}

/** Cleans up copies whose record could not be saved. */
export async function discardFromDrive(ids: string[]): Promise<void> {
  for (const id of ids) {
    await driveGateway().trash(id).catch((error: unknown) => {
      console.error("An unused Google Drive copy could not be removed", error instanceof Error ? error.message : error);
    });
  }
}
