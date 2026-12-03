import type { ErrorRequestHandler } from "express";
import multer from "multer";
import { DriveError, DriveNotConfiguredError } from "../modules/drive/drive.client";
import { GmailNotConfiguredError } from "../modules/gmail/gmail.client";
import { isUniqueViolation } from "../repositories/shared";
import { UnsupportedDocumentTypeError } from "./upload.middleware";

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof multer.MulterError) {
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    res.status(status).json({ message: error.message });
    return;
  }
  if (error instanceof UnsupportedDocumentTypeError) {
    res.status(400).json({ message: error.message });
    return;
  }
  if (error instanceof DriveError) {
    res.status(502).json({ message: error.message });
    return;
  }
  if (error instanceof GmailNotConfiguredError || error instanceof DriveNotConfiguredError) {
    res.status(409).json({ message: error.message });
    return;
  }
  if (isUniqueViolation(error)) {
    res.status(409).json({ message: "This record already exists" });
    return;
  }

  console.error(error);
  res.status(500).json({ message: "Internal server error" });
};
