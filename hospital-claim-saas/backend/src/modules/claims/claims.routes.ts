import { Router } from "express";
import { UserRole } from "../../types/workflow.types";
import { allowRoles } from "../../middleware/rbac.middleware";
import { requireAuth } from "../../middleware/auth.middleware";
import { uploadClaimDocument } from "../../middleware/upload.middleware";
import {
  advanceClaim,
  createClaim,
  deleteClaimDocument,
  downloadClaimDocument,
  getClaimJourneys,
  getClaim,
  getStepDetail,
  saveStepDetail,
  unlinkStepDocument,
  listClaims,
  stageCounts,
  uploadClaimDocument as saveClaimDocument,
} from "./claims.controller";

const router = Router();
router.use(requireAuth);
router.get("/summary/stages", stageCounts);
router.get("/", listClaims);
router.get("/journeys", getClaimJourneys);
router.post("/", allowRoles(UserRole.ADMIN, UserRole.FRONT_DESK, UserRole.TPA_DESK), createClaim);
router.post("/:id/documents", uploadClaimDocument, saveClaimDocument);
router.get("/:id/documents/:docId/file", downloadClaimDocument);
router.delete("/:id/documents/:docId", deleteClaimDocument);
router.get("/:id/steps/:stepKey", getStepDetail);
router.put("/:id/steps/:stepKey", saveStepDetail);
router.delete("/:id/steps/:stepKey/documents/:docId", unlinkStepDocument);
router.get("/:id", getClaim);
router.patch("/:id/stage", advanceClaim);

export default router;
