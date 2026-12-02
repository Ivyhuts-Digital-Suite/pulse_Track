import type { Request, Response, NextFunction } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { User } from "../../models/User.model";

const statusSchema = z.object({
  status: z.enum(["ACTIVE", "PENDING_APPROVAL", "REJECTED"]),
}).strict();

const publicUserFields = "name email role department status isActive createdAt";

export async function listActiveUsers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const users = await User.find({
      hospitalId: req.user!.hospitalId,
      isActive: true,
      $or: [{ status: "ACTIVE" }, { status: { $exists: false } }],
    })
      .select(publicUserFields)
      .sort({ name: 1 })
      .lean();
    res.json(users.map((user) => ({ ...user, status: user.status ?? "ACTIVE", _id: user._id.toString() })));
  } catch (error) {
    next(error);
  }
}

export async function listUsers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const users = await User.find({ hospitalId: req.user!.hospitalId })
      .select(publicUserFields)
      .sort({ name: 1 })
      .lean();
    res.json(users.map((user) => ({
      ...user,
      status: user.status ?? (user.isActive ? "ACTIVE" : "REJECTED"),
      _id: user._id.toString(),
    })));
  } catch (error) {
    next(error);
  }
}

export async function updateUserStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!Types.ObjectId.isValid(userId)) {
      res.status(400).json({ message: "Invalid user identifier" });
      return;
    }

    const parsedBody = statusSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ message: "A valid user status is required" });
      return;
    }

    const user = await User.findOneAndUpdate(
      { _id: userId, hospitalId: req.user!.hospitalId },
      {
        $set: {
          status: parsedBody.data.status,
          isActive: parsedBody.data.status === "ACTIVE",
        },
      },
      { new: true, runValidators: true },
    ).select(publicUserFields).lean();

    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }

    res.json({ ...user, _id: user._id.toString() });
  } catch (error) {
    next(error);
  }
}
