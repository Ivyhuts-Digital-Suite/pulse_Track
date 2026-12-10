import { env } from "../../config/env";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { demoUsers, retiredDemoEmails } from "../../services/demoSeed.service";
import { isGmailConfigured } from "./gmail.client";

export interface GmailAccess {
  configured: boolean;
  /** Whether this account may read and send hospital mail. */
  allowed: boolean;
  reason?: string;
}

const demoEmails = new Set([...demoUsers.map((user) => user.email), ...retiredDemoEmails]);

/**
 * The demo passwords are public, so demo accounts are kept out of the mailbox unless explicitly allowed.
 * GMAIL_ALLOWED_USERS narrows access further to a list of named accounts.
 */
export function gmailAccess(user: Pick<AuthenticatedUser, "email">): GmailAccess {
  const configured = isGmailConfigured();
  const email = user.email.toLowerCase();
  const allowedUsers = env.GMAIL_ALLOWED_USERS.split(",").map((item) => item.trim()).filter(Boolean);
  if (demoEmails.has(email) && env.GMAIL_ALLOW_DEMO_USERS !== "true") {
    return { configured, allowed: false, reason: "Demo accounts cannot use Gmail." };
  }
  if (allowedUsers.length > 0 && !allowedUsers.includes(email)) {
    return { configured, allowed: false, reason: "Your account is not on the Gmail access list." };
  }
  return { configured, allowed: true, ...(configured ? {} : { reason: "Gmail is not configured." }) };
}
