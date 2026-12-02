import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { allowRoles } from "../../middleware/rbac.middleware";
import { UserRole } from "../../types/workflow.types";

const router = Router();
router.use(requireAuth, allowRoles(UserRole.ADMIN));
router.post("/sync", (_req, res) => {
  res.status(501).json({ message: "Email sync integration is not configured yet" });
});
router.post("/webhook", (_req, res) => {
  res.status(501).json({ message: "Email webhook integration is not configured yet" });
});

export default router;
