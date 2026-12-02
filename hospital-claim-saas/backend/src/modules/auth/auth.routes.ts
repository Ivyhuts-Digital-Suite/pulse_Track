import { Router } from "express";
import { login, register, registrationDepartments } from "./auth.controller";

const router = Router();
router.get("/departments", registrationDepartments);
router.post("/register", register);
router.post("/login", login);

export default router;
