import { Router } from "express";
import { UserRole } from "../../types/workflow.types";
import { allowRoles } from "../../middleware/rbac.middleware";
import { requireAuth } from "../../middleware/auth.middleware";
import { createClaim, downloadClaimDocument, getClaim, listClaims } from "./claims.controller";

const router = Router();
router.use(requireAuth);
router.get("/", listClaims);
router.post("/", allowRoles(UserRole.ADMIN, UserRole.FRONT_DESK, UserRole.TPA_DESK), createClaim);
router.get("/:id/documents/:docId/file", downloadClaimDocument);
router.get("/:id", getClaim);

export default router;
