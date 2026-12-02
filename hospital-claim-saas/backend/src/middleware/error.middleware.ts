import type { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import multer from "multer";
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
  if (error instanceof mongoose.Error.ValidationError) {
    res.status(400).json({ message: error.message });
    return;
  }
  if (error instanceof mongoose.Error.CastError) {
    res.status(400).json({ message: "Invalid resource identifier" });
    return;
  }

  console.error(error);
  res.status(500).json({ message: "Internal server error" });
};
