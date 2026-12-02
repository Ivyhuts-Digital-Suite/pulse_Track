import { randomUUID } from "crypto";
import { mkdirSync } from "fs";
import { tmpdir } from "os";
import multer from "multer";
import path from "path";

export const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
// Vercel functions can only write to the temp directory.
export const claimUploadsDirectory = process.env.VERCEL
  ? path.join(tmpdir(), "uploads", "claims")
  : path.resolve(__dirname, "../../uploads/claims");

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

mkdirSync(claimUploadsDirectory, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, claimUploadsDirectory),
  filename: (_req, file, callback) => {
    const extension = extensionByMimeType[file.mimetype];
    callback(null, `${randomUUID()}${extension}`);
  },
});

export const uploadClaimDocument = multer({
  storage,
  limits: { fileSize: MAX_DOCUMENT_SIZE, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!extensionByMimeType[file.mimetype]) {
      callback(new UnsupportedDocumentTypeError());
      return;
    }
    callback(null, true);
  },
}).single("file");
