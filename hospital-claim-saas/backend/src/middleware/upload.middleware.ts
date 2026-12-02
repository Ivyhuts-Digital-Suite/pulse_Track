import { randomUUID } from "crypto";
import multer from "multer";
import path from "path";

// Vercel rejects request bodies above 4.5 MB.
export const MAX_DOCUMENT_SIZE = 4 * 1024 * 1024;
// Only read for documents uploaded before files were stored in the database.
export const claimUploadsDirectory = path.resolve(__dirname, "../../uploads/claims");

const extensionByMimeType: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

export class UnsupportedDocumentTypeError extends Error {
  constructor() {
    super("Only PDF, JPEG, PNG, GIF, and WebP files are supported");
    this.name = "UnsupportedDocumentTypeError";
  }
}

export function storedFileName(mimeType: string): string {
  return `${randomUUID()}${extensionByMimeType[mimeType]}`;
}

export const uploadClaimDocument = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOCUMENT_SIZE, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!extensionByMimeType[file.mimetype]) {
      callback(new UnsupportedDocumentTypeError());
      return;
    }
    callback(null, true);
  },
}).single("file");
