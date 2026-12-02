import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { createPatient, listPatients } from "./patients.controller";

const router = Router();
router.use(requireAuth);
router.get("/", listPatients);
router.post("/", createPatient);

export default router;
