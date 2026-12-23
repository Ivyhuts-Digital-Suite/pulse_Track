import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../../config/env";
import { findTenantClaim } from "../../repositories/claim.repository";
import { findJourney, listFilesOutsideDrive, moveFileToDrive } from "../../repositories/journey.repository";
import { UserRole } from "../../types/workflow.types";
import { recordAuditEvent } from "../audit/audit.service";
import { consentPage, escapeHtml } from "../shared/consentPage";
import { storedContent } from "../journeys/journey.files";
import { driveAccess } from "./drive.access";
import { canStartDriveConsent, defaultFolderName, driveGateway, driveOauthClient, driveScopes } from "./drive.client";
import { storeInDrive } from "./drive.storage";

// Kept small so that one run finishes within a serverless request.
const filesPerRun = 5;

export function requireDriveAccount(req: Request, res: Response, next: NextFunction): void {
  const access = driveAccess(req.user!);
  if (!access.allowed) res.status(403).json({ message: access.reason });
  else next();
}

export async function driveStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const access = driveAccess(req.user!);
    // Shown only to accounts that may use Drive. Never fails the status.
    const email = access.allowed && access.configured ? await driveGateway().accountEmail?.().catch(() => null) ?? null : null;
    res.json({
      ...access,
      ...(email ? { email } : {}),
      folderName: env.GOOGLE_DRIVE_FOLDER_NAME || defaultFolderName,
      waiting: access.allowed ? (await listFilesOutsideDrive(req.user!.hospitalId)).length : 0,
      canConnect: access.allowed && req.user!.role === UserRole.ADMIN && canStartDriveConsent(),
    });
  } catch (error) {
    next(error);
  }
}

export function driveAuthUrl(req: Request, res: Response): void {
  if (!canStartDriveConsent()) {
    res.status(409).json({ message: "Set the Google client ID, secret and GOOGLE_DRIVE_REDIRECT_URI first." });
    return;
  }
  const state = jwt.sign({ purpose: "drive-consent", userId: req.user!.userId }, env.JWT_SECRET, { expiresIn: "10m" });
  res.json({
    url: driveOauthClient().generateAuthUrl({ access_type: "offline", prompt: "consent", scope: driveScopes, state }),
  });
}

/** Google redirects here after consent. The signed state proves that an administrator started it. */
export async function driveCallback(req: Request, res: Response): Promise<void> {
  try {
    const payload = jwt.verify(String(req.query.state ?? ""), env.JWT_SECRET);
    if (typeof payload === "string" || payload.purpose !== "drive-consent") throw new Error("Unexpected state");
  } catch {
    consentPage(res, 400, "Link expired", "<p>Start the Google Drive connection again from Settings.</p>");
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  if (!code) {
    consentPage(res, 400, "Google Drive not connected", "<p>Google did not return an authorization code.</p>");
    return;
  }
  try {
    const { tokens } = await driveOauthClient().getToken(code);
    if (!tokens.refresh_token) {
      consentPage(res, 400, "No refresh token received", "<p>Remove the app's access in your Google account, then connect again.</p>");
      return;
    }
    consentPage(res, 200, "Google Drive authorised", `<p>Copy this value into <code>GOOGLE_DRIVE_REFRESH_TOKEN</code> in the backend environment, then restart or redeploy. It is shown only once and is not stored by the app.</p><textarea readonly rows="4" style="width:100%">${escapeHtml(tokens.refresh_token)}</textarea>`);
  } catch (error) {
    console.error("Google Drive consent failed", error instanceof Error ? error.message : error);
    consentPage(res, 502, "Google Drive not connected", "<p>Google rejected the authorization. Check the client ID, secret and redirect URI.</p>");
  }
}

/**
 * Copies documents still held in the database into Drive, a few at a time. A database copy is cleared only
 * after Drive has confirmed it received the same bytes.
 */
export async function moveToDrive(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!driveAccess(req.user!).configured) {
      res.status(409).json({ message: "Google Drive is not configured." });
      return;
    }
    const hospitalId = req.user!.hospitalId;
    const waiting = await listFilesOutsideDrive(hospitalId);
    let moved = 0;
    let failed = 0;
    let unreadable = 0;
    for (const file of waiting) {
      if (moved + failed >= filesPerRun) break;
      const journey = await findJourney(file.journeyId, hospitalId);
      if (!journey) continue;
      const claim = journey.claimId ? await findTenantClaim(journey.claimId, hospitalId) ?? undefined : undefined;
      const content = await storedContent(journey, claim, file);
      if (!content) {
        unreadable += 1;
        continue;
      }
      try {
        const copy = await storeInDrive({ folder: journey.tag, name: file.originalName, mimeType: file.mimeType, content });
        await moveFileToDrive(file._id, copy);
        moved += 1;
      } catch (error) {
        console.error("A document could not be moved to Google Drive", error instanceof Error ? error.message : error);
        failed += 1;
      }
    }
    if (moved > 0) await recordAuditEvent(req.user!, hospitalId, "DOCUMENTS_MOVED_TO_DRIVE", { count: moved });
    res.json({ moved, failed, unreadable, waiting: (await listFilesOutsideDrive(hospitalId)).length });
  } catch (error) {
    next(error);
  }
}
