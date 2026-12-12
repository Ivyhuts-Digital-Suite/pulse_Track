import express from "express";
import cors from "cors";
import authRoutes from "./modules/auth/auth.routes";
import claimsRoutes from "./modules/claims/claims.routes";
import chatRoutes from "./modules/chat/chat.routes";
import auditRoutes from "./modules/audit/audit.routes";
import journeyRoutes from "./modules/journeys/journey.routes";
import gmailRoutes from "./modules/gmail/gmail.routes";
import driveRoutes from "./modules/drive/drive.routes";
import usersRoutes from "./modules/users/users.routes";
import patientsRoutes from "./modules/patients/patients.routes";
import { errorHandler } from "./middleware/error.middleware";
import { reportSentEmails } from "./modules/gmail/gmail.sent";
import { env } from "./config/env";

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(reportSentEmails);

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.use("/api/auth", authRoutes);
app.use("/api/claims", claimsRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/journeys", journeyRoutes);
app.use("/api/gmail", gmailRoutes);
app.use("/api/drive", driveRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/patients", patientsRoutes);
app.use(errorHandler);

export { app };
export default app;
