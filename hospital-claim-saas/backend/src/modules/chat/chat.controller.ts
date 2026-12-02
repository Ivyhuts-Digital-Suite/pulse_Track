import type { Request, Response, NextFunction } from "express";
import { insertMessage, listMessages, markRead } from "../../repositories/chat.repository";
import { findTenantClaim } from "../../repositories/claim.repository";
import { isId } from "../../repositories/shared";

async function findTenantCase(req: Request, res: Response) {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  if (!isId(caseId)) {
    res.status(400).json({ message: "Invalid claim identifier" });
    return null;
  }
  const claim = await findTenantClaim(caseId, req.user!.hospitalId);
  if (!claim) res.status(404).json({ message: "Claim not found" });
  return claim;
}

export async function getMessages(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claim = await findTenantCase(req, res);
    if (!claim) return;
    res.json(await listMessages(req.user!.hospitalId, claim._id));
  } catch (error) {
    next(error);
  }
}

export async function sendMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claim = await findTenantCase(req, res);
    if (!claim) return;
    const body = typeof req.body.body === "string" ? req.body.body.trim() : "";
    if (!body || body.length > 5000) {
      res.status(400).json({ message: "Message must contain 1 to 5000 characters" });
      return;
    }
    const message = await insertMessage(req.user!.hospitalId, claim._id, req.user!.userId, body);
    res.status(201).json(message);
  } catch (error) {
    next(error);
  }
}

export async function markMessagesRead(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claim = await findTenantCase(req, res);
    if (!claim) return;
    await markRead(req.user!.hospitalId, claim._id, req.user!.userId);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}
