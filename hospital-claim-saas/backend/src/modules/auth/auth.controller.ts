import type { Request, Response, NextFunction } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../../config/env";
import { findActiveHospitalId } from "../../repositories/hospital.repository";
import { isUniqueViolation } from "../../repositories/shared";
import { createPendingUser, findUserByEmail, listTenantUsers, userEmailExists } from "../../repositories/user.repository";
import { UserRole } from "../../types/workflow.types";

const registerSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
  role: z.nativeEnum(UserRole),
  department: z.string().trim().max(120).optional(),
}).strict();

export async function register(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsedBody = registerSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ message: "Registration details are invalid", errors: parsedBody.error.flatten() });
      return;
    }

    const hospitalId = await findActiveHospitalId("CITYCARE");
    if (!hospitalId) {
      res.status(503).json({ message: "Account registration is unavailable because no active hospital tenant is configured." });
      return;
    }

    const email = parsedBody.data.email.toLowerCase();
    if (await userEmailExists(hospitalId, email)) {
      res.status(409).json({ message: "An account with this email already exists." });
      return;
    }

    await createPendingUser({
      hospitalId,
      name: parsedBody.data.fullName,
      email,
      passwordHash: await bcrypt.hash(parsedBody.data.password, 12),
      role: parsedBody.data.role,
      department: parsedBody.data.department,
    });

    res.status(201).json({
      message: "Account created. An administrator must activate your account before you can sign in.",
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ message: "An account with this email already exists." });
      return;
    }
    next(error);
  }
}

export async function registrationDepartments(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const hospitalId = await findActiveHospitalId("CITYCARE");
    if (!hospitalId) {
      res.status(503).json({ message: "Account registration is unavailable because no active hospital tenant is configured." });
      return;
    }

    const users = await listTenantUsers(hospitalId, true);
    const departments: Record<UserRole, string[]> = {
      [UserRole.ADMIN]: [],
      [UserRole.FRONT_DESK]: [],
      [UserRole.TPA_DESK]: [],
      [UserRole.CLINICAL]: [],
    };
    for (const user of users) {
      const department = user.department?.trim();
      if (department && !departments[user.role].some((item) => item.toLowerCase() === department.toLowerCase())) {
        departments[user.role].push(department);
      }
    }
    res.json(departments);
  } catch (error) {
    next(error);
  }
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";
    if (!email || !password) {
      res.status(400).json({ message: "Email and password are required" });
      return;
    }

    const user = await findUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      res.status(401).json({ message: "Invalid email or password" });
      return;
    }
    if (user.status === "PENDING_APPROVAL") {
      res.status(403).json({ message: "Your account is pending administrator approval." });
      return;
    }
    if (user.status === "REJECTED" || !user.isActive) {
      res.status(403).json({ message: "Your account is not active. Contact a hospital administrator." });
      return;
    }

    const userId = user._id;
    const hospitalId = user.hospitalId;
    const token = jwt.sign(
      { userId, hospitalId, role: user.role, name: user.name, email: user.email },
      env.JWT_SECRET,
      { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"] },
    );

    res.json({
      token,
      user: { id: userId, hospitalId, name: user.name, email: user.email, role: user.role },
    });
  } catch (error) {
    next(error);
  }
}
