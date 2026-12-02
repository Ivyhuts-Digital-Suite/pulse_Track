import { AuditLog } from "../../models/AuditLog.model";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import type { Types } from "mongoose";

export async function recordAuditEvent(
  actor: AuthenticatedUser,
  caseId: Types.ObjectId,
  action: string,
  details?: Record<string, unknown>,
): Promise<void> {
  await AuditLog.create({
    hospitalId: actor.hospitalId,
    caseId,
    actorId: actor.userId,
    action,
    details,
  });
}
