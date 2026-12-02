import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { allowRoles } from "../../middleware/rbac.middleware";
import { UserRole } from "../../types/workflow.types";
import { listActiveUsers, listUsers, updateUserStatus } from "./users.controller";

const router = Router();
router.get("/active", requireAuth, listActiveUsers);
router.use(requireAuth, allowRoles(UserRole.ADMIN));
router.get("/", listUsers);
router.patch("/:id/status", updateUserStatus);

export default router;
