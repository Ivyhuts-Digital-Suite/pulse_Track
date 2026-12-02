import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { getMessages, markMessagesRead, sendMessage } from "./chat.controller";

const router = Router();
router.use(requireAuth);
router.get("/:caseId", getMessages);
router.post("/:caseId", sendMessage);
router.post("/:caseId/read", markMessagesRead);

export default router;
