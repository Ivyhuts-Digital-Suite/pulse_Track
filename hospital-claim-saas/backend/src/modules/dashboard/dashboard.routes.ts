import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { getJourney } from "./dashboard.controller";

const router = Router();
router.use(requireAuth);
router.get("/journey", getJourney);

export default router;
