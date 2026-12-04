import multer from "multer";
import path from "path";
import { attachmentMimeType, docxType } from "../modules/gmail/gmail.matching";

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
  "image/bmp": ".bmp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  [docxType]: ".docx",
};

export class UnsupportedDocumentTypeError extends Error {
  constructor() {
    super("Only PDF, JPEG, PNG, GIF, WebP, BMP, HEIC and Word (DOCX) files are supported");
    this.name = "UnsupportedDocumentTypeError";
  }
}

export const uploadDocument = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOCUMENT_SIZE, files: 1 },
  fileFilter: (_req, file, callback) => {
    // Browsers do not always know the type of a HEIC or Word file, so the extension is trusted too.
    const mimeType = attachmentMimeType(file.originalname, file.mimetype);
    if (!mimeType || !extensionByMimeType[mimeType]) {
      callback(new UnsupportedDocumentTypeError());
      return;
    }
    file.mimetype = mimeType;
    callback(null, true);
  },
}).single("file");
