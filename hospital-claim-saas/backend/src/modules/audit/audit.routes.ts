import { Router } from "express";
import { listAuditLogs } from "../../repositories/audit.repository";
import { findTenantClaim } from "../../repositories/claim.repository";
import { isId } from "../../repositories/shared";
import { requireAuth } from "../../middleware/auth.middleware";

const router = Router();
router.use(requireAuth);
router.get("/:caseId", async (req, res, next) => {
  try {
    const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
    if (!isId(caseId)) {
      res.status(400).json({ message: "Invalid claim identifier" });
      return;
    }
    const claim = await findTenantClaim(caseId, req.user!.hospitalId);
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    res.json(await listAuditLogs(req.user!.hospitalId, caseId));
  } catch (error) {
    next(error);
  }
});

export default router;
