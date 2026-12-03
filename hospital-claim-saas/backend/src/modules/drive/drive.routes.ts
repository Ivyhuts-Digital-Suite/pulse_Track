import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { allowRoles } from "../../middleware/rbac.middleware";
import { UserRole } from "../../types/workflow.types";
import { driveAuthUrl, driveCallback, driveStatus, moveToDrive, requireDriveAccount } from "./drive.controller";

const router = Router();
// Google calls this one; it checks the signed state.
router.get("/callback", driveCallback);

router.use(requireAuth);
router.get("/status", driveStatus);
router.get("/auth-url", allowRoles(UserRole.ADMIN), requireDriveAccount, driveAuthUrl);
router.post("/move", allowRoles(UserRole.ADMIN), requireDriveAccount, moveToDrive);

export default router;
