import type { Request, Response } from "express";
import app from "../hospital-claim-saas/backend/src/app";
import { connectDB } from "../hospital-claim-saas/backend/src/config/db";

export default async function handler(req: Request, res: Response): Promise<void> {
  await connectDB();
  app(req, res);
}
