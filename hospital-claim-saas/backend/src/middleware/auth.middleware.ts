import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { isId } from "../repositories/shared";
import { findActiveSessionUser } from "../repositories/user.repository";
import { UserRole } from "../types/workflow.types";

export interface AuthenticatedUser {
  userId: string;
  hospitalId: string;
  role: UserRole;
  name: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authorization = req.header("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;

  if (!token) {
    res.status(401).json({ message: "Authentication required" });
    return;
  }

  let payload: jwt.JwtPayload;
  try {
    const verifiedPayload = jwt.verify(token, env.JWT_SECRET);
    if (typeof verifiedPayload === "string") {
      res.status(401).json({ message: "Invalid authentication token" });
      return;
    }
    payload = verifiedPayload;
  } catch {
    res.status(401).json({ message: "Invalid or expired authentication token" });
    return;
  }

  if (
    !isId(payload.userId) ||
    !isId(payload.hospitalId) ||
    !Object.values(UserRole).includes(payload.role as UserRole) ||
    typeof payload.name !== "string" ||
    typeof payload.email !== "string"
  ) {
    res.status(401).json({ message: "Invalid authentication token" });
    return;
  }

  try {
    const user = await findActiveSessionUser(payload.userId, payload.hospitalId);
    if (!user) {
      res.status(401).json({ message: "User session is no longer active. Please sign in again." });
      return;
    }

    req.user = {
      userId: user._id,
      hospitalId: user.hospitalId,
      role: user.role,
      name: user.name,
      email: user.email,
    };
    next();
  } catch (error) {
    next(error);
  }
}
