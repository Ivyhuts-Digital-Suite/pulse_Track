import { demoGoogleAllowed } from "../../config/env";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { demoUsers, retiredDemoEmails } from "../../services/demoSeed.service";
import { isDriveConfigured } from "./drive.client";

export interface DriveAccess {
  configured: boolean;
  /** Whether this account may add to and open the hospital's Drive. */
  allowed: boolean;
  reason?: string;
}

const demoEmails = new Set(demoUsers.map((user) => user.email));
const retiredEmails = new Set(retiredDemoEmails);

/**
 * Demo accounts, whose password is public, may use the hospital's Drive only where ALLOW_DEMO_GOOGLE allows it: by
 * default in local development, and in production only when it is "true". Otherwise their uploads stay in the
 * database. Retired demo logins are always kept out.
 */
export function driveAccess(user: Pick<AuthenticatedUser, "email">): DriveAccess {
  const configured = isDriveConfigured();
  const email = user.email.toLowerCase();
  if (retiredEmails.has(email) || (demoEmails.has(email) && !demoGoogleAllowed)) {
    return { configured, allowed: false, reason: "Demo accounts cannot use Google Drive." };
  }
  return { configured, allowed: true, ...(configured ? {} : { reason: "Google Drive is not configured." }) };
}
