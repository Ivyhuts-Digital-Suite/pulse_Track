import type { Request, Response, NextFunction } from "express";
import { Types } from "mongoose";
import { ChatMessage } from "../../models/ChatMessage.model";
import { ClaimCase } from "../../models/ClaimCase.model";

async function findTenantCase(req: Request, res: Response) {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  if (!Types.ObjectId.isValid(caseId)) {
    res.status(400).json({ message: "Invalid claim identifier" });
    return null;
  }
  const claim = await ClaimCase.findOne({
    _id: caseId,
    hospitalId: req.user!.hospitalId,
  }).select("_id");
  if (!claim) res.status(404).json({ message: "Claim not found" });
  return claim;
}

export async function getMessages(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claim = await findTenantCase(req, res);
    if (!claim) return;
    const messages = await ChatMessage.find({
      hospitalId: req.user!.hospitalId,
      caseId: claim._id,
    })
      .sort({ createdAt: 1 })
      .populate("senderId", "name role")
      .populate("readReceipts", "name role");
    res.json(messages);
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
    const message = await ChatMessage.create({
      hospitalId: req.user!.hospitalId,
      caseId: claim._id,
      senderId: req.user!.userId,
      body,
      readReceipts: [req.user!.userId],
    });
    res.status(201).json(message);
  } catch (error) {
    next(error);
  }
}

export async function markMessagesRead(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claim = await findTenantCase(req, res);
    if (!claim) return;
    await ChatMessage.updateMany(
      { hospitalId: req.user!.hospitalId, caseId: claim._id, senderId: { $ne: req.user!.userId } },
      { $addToSet: { readReceipts: req.user!.userId } },
    );
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}
