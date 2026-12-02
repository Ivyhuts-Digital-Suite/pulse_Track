import express from "express";
import cors from "cors";
import authRoutes from "./modules/auth/auth.routes";
import claimsRoutes from "./modules/claims/claims.routes";
import chatRoutes from "./modules/chat/chat.routes";
import auditRoutes from "./modules/audit/audit.routes";
import emailSyncRoutes from "./modules/email-sync/emailSync.routes";
import dashboardRoutes from "./modules/dashboard/dashboard.routes";
import usersRoutes from "./modules/users/users.routes";
import patientsRoutes from "./modules/patients/patients.routes";
import { errorHandler } from "./middleware/error.middleware";
import { env } from "./config/env";

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.use("/api/auth", authRoutes);
app.use("/api/claims", claimsRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/email-sync", emailSyncRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/patients", patientsRoutes);
app.use(errorHandler);

export { app };
export default app;
