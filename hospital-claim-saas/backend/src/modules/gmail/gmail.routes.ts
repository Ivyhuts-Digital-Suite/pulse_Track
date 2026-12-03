import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { allowRoles } from "../../middleware/rbac.middleware";
import { UserRole } from "../../types/workflow.types";
import {
  assign,
  authUrl,
  dismiss,
  getContacts,
  gmailStatus,
  oauthCallback,
  requireGmail,
  requireGmailAccount,
  saveContacts,
  sync,
  unmatched,
  watch,
  webhook,
} from "./gmail.controller";

const router = Router();
// Google calls these two; each checks its own secret.
router.get("/callback", oauthCallback);
router.post("/webhook", webhook);

router.use(requireAuth);
router.get("/status", gmailStatus);
router.get("/auth-url", allowRoles(UserRole.ADMIN), requireGmailAccount, authUrl);
router.post("/sync", requireGmail, sync);
router.post("/watch", allowRoles(UserRole.ADMIN), requireGmail, watch);
router.get("/unmatched", requireGmailAccount, unmatched);
router.post("/unmatched/:id/assign", requireGmail, assign);
router.delete("/unmatched/:id", requireGmailAccount, dismiss);
router.get("/contacts", getContacts);
router.put("/contacts", allowRoles(UserRole.ADMIN), requireGmailAccount, saveContacts);

export default router;
