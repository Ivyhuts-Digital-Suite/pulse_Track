import type { ErrorRequestHandler } from "express";
import multer from "multer";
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
  if (error instanceof GmailNotConfiguredError) {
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
