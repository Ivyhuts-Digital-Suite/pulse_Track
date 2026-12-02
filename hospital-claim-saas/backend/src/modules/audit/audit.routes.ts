import { Router } from "express";
import { Types } from "mongoose";
import { AuditLog } from "../../models/AuditLog.model";
import { ClaimCase } from "../../models/ClaimCase.model";
import { requireAuth } from "../../middleware/auth.middleware";

const router = Router();
router.use(requireAuth);
router.get("/:caseId", async (req, res, next) => {
  try {
    const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
    if (!Types.ObjectId.isValid(caseId)) {
      res.status(400).json({ message: "Invalid claim identifier" });
      return;
    }
    const claim = await ClaimCase.exists({
      _id: caseId,
      hospitalId: req.user!.hospitalId,
    });
    if (!claim) {
      res.status(404).json({ message: "Claim not found" });
      return;
    }
    const events = await AuditLog.find({
      hospitalId: req.user!.hospitalId,
      caseId,
    }).sort({ createdAt: -1 }).populate("actorId", "name role");
    res.json(events);
  } catch (error) {
    next(error);
  }
});

export default router;
