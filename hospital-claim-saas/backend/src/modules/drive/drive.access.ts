import { env } from "../../config/env";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { demoUsers, retiredDemoEmails } from "../../services/demoSeed.service";
import { isDriveConfigured } from "./drive.client";

export interface DriveAccess {
  configured: boolean;
  /** Whether this account may add to and open the hospital's Drive. */
  allowed: boolean;
  reason?: string;
}

const demoEmails = new Set([...demoUsers.map((user) => user.email), ...retiredDemoEmails]);

/**
 * The demo passwords are public, so demo accounts are kept out of the hospital's Drive unless explicitly
 * allowed. Their uploads stay in the database.
 */
export function driveAccess(user: Pick<AuthenticatedUser, "email">): DriveAccess {
  const configured = isDriveConfigured();
  if (demoEmails.has(user.email.toLowerCase()) && env.GOOGLE_DRIVE_ALLOW_DEMO_USERS !== "true") {
    return { configured, allowed: false, reason: "Demo accounts cannot use Google Drive." };
  }
  return { configured, allowed: true, ...(configured ? {} : { reason: "Google Drive is not configured." }) };
}
