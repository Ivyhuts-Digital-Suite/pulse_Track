/** Moves document content in and out of Google Drive. */
import { createHash } from "crypto";
import { maskIds } from "../gmail/gmail.compose";
import { driveGateway, DriveError, DriveNotConfiguredError, type DriveCopy, type DriveUpload } from "./drive.client";

function failed(action: string, error: unknown): never {
  if (error instanceof DriveNotConfiguredError || error instanceof DriveError) throw error;
  console.error(`Google Drive ${action} failed`, error instanceof Error ? error.message : error);
  throw new DriveError(`Google Drive could not ${action} the document. Check the Drive connection and try again.`);
}

/** Stores a document and confirms that Drive received exactly those bytes. */
export async function storeInDrive(file: DriveUpload): Promise<DriveCopy> {
  let copy: DriveCopy;
  try {
    // Government ID numbers are kept out of file names, which show up in Drive listings and searches.
    copy = await driveGateway().upload({ ...file, name: maskIds(file.name) });
  } catch (error) {
    failed("save", error);
  }
  if (copy.md5 && copy.md5 !== createHash("md5").update(file.content).digest("hex")) {
    await discardFromDrive([copy.id]);
    throw new DriveError("Google Drive did not receive the document intact. Try again.");
  }
  return copy;
}

export async function readFromDrive(id: string): Promise<Buffer | null> {
  try {
    return await driveGateway().download(id);
  } catch (error) {
    failed("open", error);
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
