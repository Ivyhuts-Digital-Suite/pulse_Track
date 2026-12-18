import type { ErrorRequestHandler } from "express";
import multer from "multer";
import { isConnectionError } from "../config/db";
import { DriveError, DriveNotConfiguredError } from "../modules/drive/drive.client";
import { GmailNotConfiguredError } from "../modules/gmail/gmail.client";
import { isUniqueViolation } from "../repositories/shared";
import { UnsupportedDocumentTypeError } from "./upload.middleware";

/** Errors from Google's client carry the request, including the refresh token, so only their message is logged. */
const isGoogleError = (error: unknown): error is Error & { response?: { data?: { error?: string } } } =>
  error instanceof Error && "config" in error && typeof (error as { config?: { url?: unknown } }).config?.url !== "undefined";

let lastGoogleLog = "";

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

  if (isGoogleError(error)) {
    const revoked = error.response?.data?.error === "invalid_grant" || error.message === "invalid_grant";
    const summary = revoked ? "Google rejected the saved sign-in (invalid_grant): reconnect the account" : `Google request failed: ${error.message}`;
    // Screens check mail every few seconds, so a lasting failure is logged once until it changes.
    if (summary !== lastGoogleLog) console.error(summary);
    lastGoogleLog = summary;
    if (revoked) {
      res.status(409).json({ message: "The Gmail connection has expired or was revoked. An admin needs to reconnect Gmail in Settings." });
      return;
    }
    res.status(502).json({ message: "Google could not complete the request. Please try again." });
    return;
  }

  if (isConnectionError(error)) {
    // The full error lists every address tried; its message and code say what happened.
    console.error(`Database unreachable: ${(error as Error).message || "connection failed"} (${String((error as { code?: unknown }).code ?? "no code")})`);
    res.status(503).json({ message: "The database could not be reached. Please try again in a moment." });
    return;
  }

  console.error(error);
  res.status(500).json({ message: "Internal server error" });
};
