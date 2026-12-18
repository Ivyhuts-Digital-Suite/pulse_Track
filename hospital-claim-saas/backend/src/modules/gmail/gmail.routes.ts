import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { allowRoles } from "../../middleware/rbac.middleware";
import { UserRole } from "../../types/workflow.types";
import {
  assign,
  attachmentContent,
  attachToPatient,
  authUrl,
  dismiss,
  identify,
  recheck,
  getContacts,
  gmailStatus,
  liveSync,
  oauthCallback,
  registerFromEmail,
  requireGmail,
  requireGmailAccount,
  saveContacts,
  sync,
  unmatched,
  watch,
  webhook,
} from "./gmail.controller";
import { clinicalMailOnly, mailbox, mailboxAttachment, mailboxReviewed, mailboxSeen, mailboxUnseen } from "./gmail.mailbox";

const router = Router();
// Google calls these two; each checks its own secret.
router.get("/callback", oauthCallback);
router.post("/webhook", webhook);

router.use(requireAuth);
router.get("/status", gmailStatus);
router.get("/mailbox", allowRoles(UserRole.ADMIN, UserRole.TPA_DESK, UserRole.CLINICAL), requireGmailAccount, mailbox);
router.get("/mailbox/unseen", allowRoles(UserRole.ADMIN, UserRole.TPA_DESK, UserRole.CLINICAL), requireGmailAccount, mailboxUnseen);
router.post("/mailbox/seen", allowRoles(UserRole.ADMIN, UserRole.TPA_DESK, UserRole.CLINICAL), requireGmailAccount, mailboxSeen);
router.post("/mailbox/:id/reviewed", allowRoles(UserRole.ADMIN, UserRole.TPA_DESK, UserRole.CLINICAL), requireGmailAccount, clinicalMailOnly, mailboxReviewed);
router.get("/mailbox/:id/attachments/:index", allowRoles(UserRole.ADMIN, UserRole.TPA_DESK, UserRole.CLINICAL), requireGmail, mailboxAttachment);
router.get("/auth-url", allowRoles(UserRole.ADMIN), requireGmailAccount, authUrl);
router.post("/sync", requireGmail, sync);
router.post("/sync/auto", requireGmail, liveSync);
router.post("/watch", allowRoles(UserRole.ADMIN), requireGmail, watch);
router.get("/unmatched", requireGmailAccount, unmatched);
router.post("/unmatched/:id/assign", requireGmail, clinicalMailOnly, assign);
router.get("/unmatched/:id/attachments/:index", requireGmail, clinicalMailOnly, attachmentContent);
router.post("/unmatched/:id/register", requireGmail, clinicalMailOnly, registerFromEmail);
router.post("/unmatched/:id/attach", requireGmail, clinicalMailOnly, attachToPatient);
router.post("/unmatched/:id/identify", requireGmail, clinicalMailOnly, identify);
router.post("/emails/:id/recheck", requireGmail, recheck);
router.delete("/unmatched/:id", requireGmailAccount, clinicalMailOnly, dismiss);
router.get("/contacts", getContacts);
router.put("/contacts", allowRoles(UserRole.ADMIN), requireGmailAccount, saveContacts);

export default router;
