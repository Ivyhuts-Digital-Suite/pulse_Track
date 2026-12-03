import { readFile } from "fs/promises";
import path from "path";
import { readFromDrive } from "../drive/drive.storage";
import { claimUploadsDirectory } from "../../middleware/upload.middleware";
import { findClaimFile } from "../../repositories/claimFile.repository";
import type { ClaimDocumentRecord, ClaimRecord } from "../../repositories/claim.repository";
import { findFileContent, type JourneyFileRecord, type JourneyRecord } from "../../repositories/journey.repository";

/** Reads a document stored with a claim, including ones saved to disk before files moved to the database. */
export async function claimDocumentContent(claimId: string, document: Pick<ClaimDocumentRecord, "_id" | "fileName">): Promise<Buffer | null> {
  const stored = await findClaimFile(document._id, claimId);
  if (stored) return stored;
  if (path.basename(document.fileName) !== document.fileName) return null;
  return readFile(path.join(claimUploadsDirectory, document.fileName)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

export async function journeyFileContent(
  journey: JourneyRecord,
  claim: ClaimRecord | undefined,
  file: JourneyFileRecord,
): Promise<Buffer | null> {
  return file.driveFileId ? readFromDrive(file.driveFileId) : storedContent(journey, claim, file);
}

/** The copy held by the app itself, in the database or from before files moved there. */
export async function storedContent(
  journey: JourneyRecord,
  claim: ClaimRecord | undefined,
  file: JourneyFileRecord,
): Promise<Buffer | null> {
  if (!file.claimDocumentId) return findFileContent(file._id, journey._id);
  const document = claim?.documents.find((item) => item._id === file.claimDocumentId);
  return claim && document ? claimDocumentContent(claim._id, document) : null;
}
