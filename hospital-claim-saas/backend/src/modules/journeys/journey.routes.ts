import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { uploadDocument } from "../../middleware/upload.middleware";
import {
  action,
  byClaim,
  changeFile,
  detail,
  downloadFile,
  fetchPersonalMail,
  list,
  removeFile,
  saveStageFields,
  uploadFile,
} from "./journey.controller";

const router = Router();
router.use(requireAuth);
router.get("/", list);
router.get("/by-claim/:claimId", byClaim);
router.get("/:id", detail);
router.post("/:id/actions/:action", action);
router.post("/:id/fetch-personal-mail", fetchPersonalMail);
router.put("/:id/stages/:stage/fields", saveStageFields);
router.post("/:id/files", uploadDocument, uploadFile);
router.get("/:id/files/:fileId", downloadFile);
router.patch("/:id/files/:fileId", changeFile);
router.delete("/:id/files/:fileId", removeFile);

export default router;
