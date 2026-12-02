import type { Request, Response } from "express";
import app from "./app";
import { connectDB } from "./config/db";

export default async function handler(req: Request, res: Response): Promise<void> {
  await connectDB();
  app(req, res);
}
