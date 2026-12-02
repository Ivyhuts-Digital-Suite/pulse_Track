import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { isId } from "../../repositories/shared";
import { listTenantUsers, setUserStatus } from "../../repositories/user.repository";

const statusSchema = z.object({
  status: z.enum(["ACTIVE", "PENDING_APPROVAL", "REJECTED"]),
}).strict();

export async function listActiveUsers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json(await listTenantUsers(req.user!.hospitalId, true));
  } catch (error) {
    next(error);
  }
}

export async function listUsers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json(await listTenantUsers(req.user!.hospitalId));
  } catch (error) {
    next(error);
  }
}

export async function updateUserStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!isId(userId)) {
      res.status(400).json({ message: "Invalid user identifier" });
      return;
    }

    const parsedBody = statusSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ message: "A valid user status is required" });
      return;
    }

    const user = await setUserStatus(userId, req.user!.hospitalId, parsedBody.data.status);

    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }

    res.json(user);
  } catch (error) {
    next(error);
  }
}
