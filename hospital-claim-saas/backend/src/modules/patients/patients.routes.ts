import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { createPatient, listPatients, matchPatient } from "./patients.controller";

const router = Router();
router.use(requireAuth);
router.get("/", listPatients);
router.get("/match", matchPatient);
router.post("/", createPatient);

export default router;
