import { demoGoogleAllowed, env } from "../../config/env";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { demoUsers, retiredDemoEmails } from "../../services/demoSeed.service";
import { isGmailConfigured } from "./gmail.client";

export interface GmailAccess {
  configured: boolean;
  /** Whether this account may read and send hospital mail. */
  allowed: boolean;
  reason?: string;
}

const demoEmails = new Set(demoUsers.map((user) => user.email));
const retiredEmails = new Set(retiredDemoEmails);

/**
 * Demo accounts, whose password is public, may use the mailbox only where ALLOW_DEMO_GOOGLE allows it: by default
 * in local development, and in production only when it is "true". Retired demo logins are always kept out.
 * GMAIL_ALLOWED_USERS narrows access further to a list of named accounts.
 */
export function gmailAccess(user: Pick<AuthenticatedUser, "email">): GmailAccess {
  const configured = isGmailConfigured();
  const email = user.email.toLowerCase();
  const allowedUsers = env.GMAIL_ALLOWED_USERS.split(",").map((item) => item.trim()).filter(Boolean);
  if (retiredEmails.has(email) || (demoEmails.has(email) && !demoGoogleAllowed)) {
    return { configured, allowed: false, reason: "Demo accounts cannot use Gmail." };
  }
  if (allowedUsers.length > 0 && !allowedUsers.includes(email)) {
    return { configured, allowed: false, reason: "Your account is not on the Gmail access list." };
  }
  return { configured, allowed: true, ...(configured ? {} : { reason: "Gmail is not configured." }) };
}
